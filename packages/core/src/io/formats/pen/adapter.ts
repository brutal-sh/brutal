import {
  PEN_PAGED_VERSION,
  assertPenCompatible,
  buildPenGraph,
  buildPenGraphInSlices,
  isDataURL,
  parsePenDocument,
  penAssets,
  writePenDocument,
  withPenLibraries,
  type PenDocument,
  type PenOverride,
  type PenReadOptions,
  type PenShaderPaint
} from '@open-pencil/pen'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { computeImageHash, imageHeader, type ImageMimeType } from '@open-pencil/scene-graph/images'
import { OPEN_PENCIL_PLUGIN_DATA, withPluginData } from '@open-pencil/scene-graph/plugin-data'
import {
  fragmentTextureSources,
  MAX_FRAGMENT_SOURCE_LENGTH,
  MAX_FRAGMENT_TEXTURE_BYTES,
  MAX_FRAGMENT_TEXTURE_EDGE
} from '@open-pencil/scene-graph/shaders'

import { withTextShaper } from '#core/canvas/text/shape'
import { getCanvasKit } from '#core/canvaskit'
import { defaultIcons } from '#core/icons'
import { EXPORT_EVERY_TARGET, FIXED_SIZE_EXPORT, lowerExt } from '#core/io/formats/shared'
import { extractExportGraph } from '#core/io/subgraph'
import type {
  ExportAsset,
  ExportResult,
  IOContext,
  IOFormatAdapter,
  PenWriteOptions,
  ReadDocumentInput
} from '#core/io/types'
import { layoutAuthoredNodes } from '#core/layout'
import { withTextMeasurer } from '#core/layout/text-measurement'
import { loadDocumentFonts } from '#core/text/font/document/load'
import { prepareGraphFonts } from '#core/text/prepare'

import { loadPenIcons } from './icons'
import { keepExistingPenImageLinks, readPenImageFile } from './image-files'
import { readPenLibraries, type PenLibraryReadInput } from './libraries'

/**
 * An image's bytes: a data URL decoded by the platform's own URL handling, a file through the
 * host; null when either fails.
 */
async function loadPenImage(
  url: string,
  input: Pick<ReadDocumentInput, 'readAsset'>
): Promise<Uint8Array | null> {
  if (!isDataURL(url)) return readPenImageFile(input.readAsset, url)
  try {
    // Through `URL`, which lowercases the scheme for runtimes that only fetch `data:`.
    return new Uint8Array(await (await fetch(new URL(url))).arrayBuffer())
  } catch {
    return null
  }
}

async function loadPenImages(
  urls: readonly string[],
  input: Pick<ReadDocumentInput, 'readAsset'>
): Promise<Map<string, Uint8Array>> {
  const images = new Map<string, Uint8Array>()
  await Promise.all(
    urls.map(async (url) => {
      const bytes = await loadPenImage(url, input)
      if (bytes) images.set(url, bytes)
    })
  )
  return images
}

async function loadPenShaders(
  urls: readonly string[],
  input: Pick<ReadDocumentInput, 'readAsset'>
) {
  const sources = new Map<string, string>()
  await Promise.all(
    urls.map(async (url) => {
      try {
        const bytes = await input.readAsset?.(decodeURIComponent(url), {
          maxBytes: MAX_FRAGMENT_SOURCE_LENGTH
        })
        if (bytes && bytes.byteLength <= MAX_FRAGMENT_SOURCE_LENGTH)
          sources.set(url, new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      } catch (error) {
        // Keep the source URL and any saved snapshot when an external file is unavailable.
        console.warn('Could not load a shader source', error)
      }
    })
  )
  return sources
}

async function loadPenShaderTextures(
  samplerSources: readonly PenShaderPaint[],
  shaders: ReadonlyMap<string, string>,
  images: Map<string, Uint8Array>,
  { signal, readAsset: read }: PenLibraryReadInput
) {
  const textureURLs = new Set(
    samplerSources.flatMap((paint) =>
      fragmentTextureSources({
        source: shaders.get(paint.url) ?? paint.openPenSource ?? '',
        uniforms: paint.uniforms ?? {}
      }).map(({ url }) => url)
    )
  )
  for (const url of textureURLs) {
    signal?.throwIfAborted()
    const bytes =
      images.get(url) ??
      (read &&
        (await readPenImageFile(
          (path) => read(path, { maxBytes: MAX_FRAGMENT_TEXTURE_BYTES }),
          url
        )))
    const size = bytes && imageHeader(bytes)
    if (
      bytes &&
      bytes.byteLength <= MAX_FRAGMENT_TEXTURE_BYTES &&
      size &&
      size.width > 0 &&
      size.height > 0 &&
      Math.max(size.width, size.height) <= MAX_FRAGMENT_TEXTURE_EDGE
    )
      images.set(url, bytes)
  }
}

/** Materialize an already validated Pen document using the same layout and asset pipeline. */
export async function readPenDocumentGraph(
  doc: PenDocument,
  input: PenLibraryReadInput,
  context?: IOContext
): Promise<SceneGraph> {
  const { signal } = input
  signal?.throwIfAborted()
  const { linkedDesign, libraries } = await readPenLibraries(doc, input)
  signal?.throwIfAborted()
  const combined = libraries ? withPenLibraries(linkedDesign, libraries) : linkedDesign
  assertPenCompatible(combined, libraries?.definitions.length)
  const samplerSources: PenShaderPaint[] = []
  const assets = penAssets(combined, undefined, (paint) => samplerSources.push(paint))
  const [images, icons, shaders] = await Promise.all([
    loadPenImages(assets.images, input),
    loadPenIcons(assets.icons, context?.icons ?? defaultIcons),
    loadPenShaders(assets.shaders, input)
  ])
  await loadPenShaderTextures(samplerSources, shaders, images, input)
  // A .pen file stores its layout intent, not the sizes and positions it implies.
  signal?.throwIfAborted()
  const options: PenReadOptions = {
    images,
    libraries,
    icons: icons.source,
    shaders,
    layout: (target) =>
      layoutAuthoredNodes(
        target,
        target.getPages(Boolean(libraries)).map((page) => page.id)
      )
  }
  const yieldToHost = context?.yieldToHost
  const build = () =>
    yieldToHost
      ? buildPenGraphInSlices(linkedDesign, options, { signal, yieldToHost })
      : buildPenGraph(linkedDesign, options)
  let graph = await build()
  if (await icons.loadMissing()) graph = await build()
  signal?.throwIfAborted()
  await loadDocumentFonts(graph, input)
  signal?.throwIfAborted()
  const pages = graph.getPages(Boolean(libraries)).map((page) => page.id)
  const fonts = await prepareGraphFonts(graph, pages)
  signal?.throwIfAborted()
  if (fonts.faces.length) {
    const ck = context?.canvasKit ?? (await getCanvasKit())
    // Pen text uses the canvas paragraph metrics regardless of other open documents.
    await withTextShaper(
      ck,
      async (_shape, measure) => withTextMeasurer(measure, () => layoutAuthoredNodes(graph, pages)),
      graph
    )
  }
  signal?.throwIfAborted()
  return graph
}

const penExtensions = ['pen']

export const penFormat: IOFormatAdapter<'pen'> = {
  id: 'pen',
  label: 'Pencil Document',
  role: 'interchange-document',
  category: 'document',
  extensions: penExtensions,
  mimeTypes: ['application/json', 'text/plain'],
  support: {
    readDocument: true,
    writeDocument: true,
    ...EXPORT_EVERY_TARGET
  },
  exportOptions: FIXED_SIZE_EXPORT,
  async writeDocument(graph, options) {
    return penExportResult(graph, options)
  },
  async exportContent(request) {
    const graph =
      request.target.scope === 'document'
        ? request.graph
        : extractExportGraph(request.graph, request.target).graph
    return penExportResult(graph)
  },
  laysOutOnRead: true,
  matchesFile(fileName, mimeType) {
    return penExtensions.includes(lowerExt(fileName)) || mimeType === 'application/json'
  },
  async readDocument(input, context) {
    input.signal?.throwIfAborted()
    const doc = parsePenDocument(new TextDecoder().decode(input.data))
    input.releaseInputBytes?.()
    const graph = await readPenDocumentGraph(doc, input, context)
    // Retain Pen's slide order when this deck is saved as a native document.
    const root = graph.getNode(graph.rootId)
    graph.updateNode(graph.rootId, {
      pluginData: withPluginData(
        root?.pluginData ?? [],
        OPEN_PENCIL_PLUGIN_DATA.slideOrderBasis,
        'document'
      )
    })
    return { graph, sourceFormat: 'pen' }
  }
}

function hasLegacyLine(node: PenOverride): boolean {
  return (
    node.type === 'line' ||
    (node.children?.some(hasLegacyLine) ?? false) ||
    Object.values(node.descendants ?? {}).some(hasLegacyLine)
  )
}

export async function penExportResult(
  graph: SceneGraph,
  options?: unknown,
  target: 'pen' | 'brut' = 'pen'
): Promise<ExportResult> {
  const config = options && typeof options === 'object' ? (options as PenWriteOptions) : undefined
  const externalImages = config?.imageAssets === 'external'
  const readExisting = config?.readExistingLinkedImage
  const linkedImages =
    externalImages && typeof readExisting === 'function'
      ? await keepExistingPenImageLinks(graph, readExisting)
      : undefined
  const assets = new Map<string, ExportAsset>()
  const paths = new WeakMap<Uint8Array, string>()
  function imageURL(bytes: Uint8Array, mime: ImageMimeType, linkedURL?: string) {
    if (linkedURL && linkedImages?.get(linkedURL)?.has(bytes)) return linkedURL
    const existing = paths.get(bytes)
    if (existing) return existing
    const path = `brutal-image-${computeImageHash(bytes)}.${mime.slice('image/'.length)}`
    if (!assets.has(path)) assets.set(path, { path, content: bytes })
    const url = `./${path}`
    paths.set(bytes, url)
    return url
  }
  const doc = writePenDocument(graph, externalImages ? imageURL : undefined, target)
  // shortcut: retain legacy line headers until current-schema line export is qualified.
  if (doc.version !== PEN_PAGED_VERSION && !doc.children.some(hasLegacyLine)) doc.version = '2.22'
  return {
    format: 'pen',
    mimeType: 'application/json',
    extension: 'pen',
    data: `${JSON.stringify(doc, null, 2)}\n`,
    encoding: 'utf8',
    ...(assets.size && { assets: [...assets.values()] })
  }
}
