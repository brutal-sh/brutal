import { toUint8Array } from 'js-base64'

import {
  isDocumentAssetPath,
  isLegacyStroke,
  mapPenImagePaths,
  writePenDocument,
  type PenOverride,
  type PenPaint
} from '@open-pencil/pen'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { imageHeader } from '@open-pencil/scene-graph/images'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  parseDocumentFontDeclarations,
  readPluginData
} from '@open-pencil/scene-graph/plugin-data'
import { scriptOfNode, withScript } from '@open-pencil/scene-graph/scripts'
import {
  fragmentShaderOf,
  MAX_FRAGMENT_SOURCE_LENGTH,
  shaderOfPaint
} from '@open-pencil/scene-graph/shaders'

import { extractExportGraph } from '#core/io/subgraph'
import type { ExportAsset, ExportResult, IOData, ReadDocumentInput } from '#core/io/types'
import { documentFontDeclarations, readDocumentFontFile } from '#core/text/font/document'

import { readPenImageFile } from './image-files'
import { recoverPenLibraries, type RecoveredPenLibrary } from './libraries'

export interface PenSnapshotDependency {
  kind: 'image' | 'shader' | 'script' | 'font' | 'library'
  source: string
}

export interface PenSnapshotResult extends ExportResult {
  /** Original references for the dependency preview; archive paths remain generated and safe. */
  sources: ReadonlyMap<string, string>
  missingDependencies: PenSnapshotDependency[]
}

interface SnapshotFont {
  extension: string
  bytes: Uint8Array
}

interface RecoveredAssets {
  libraries: ReadonlyMap<string, RecoveredPenLibrary>
  fonts: ReadonlyMap<string, SnapshotFont>
  images: ReadonlyMap<string, Uint8Array>
  shaders: ReadonlyMap<string, string>
}

type ReadAsset = NonNullable<ReadDocumentInput['readAsset']>

function unresolvedPaths(graph: SceneGraph) {
  const images = new Set<string>()
  const shaders = new Set<string>()
  for (const node of graph.getAllNodes()) {
    for (const effect of node.effects) {
      const shader = effect.type === 'SHADER' ? effect.shader : undefined
      if (shader?.url && !shader.source.trim()) shaders.add(shader.url)
    }
    for (const paint of [...node.fills, ...node.strokes]) {
      if (paint.type !== 'IMAGE') continue
      if (!paint.imageHash && paint.imageSource?.hash === '') images.add(paint.imageSource.url)
      const shader = shaderOfPaint(node, paint)
      const fragment = shader && fragmentShaderOf(shader.preset)
      if (fragment?.url && !fragment.source.trim()) shaders.add(fragment.url)
    }
  }
  return { images, shaders }
}

async function readLocalAsset(read: ReadAsset, source: string, maxBytes?: number) {
  if (!isDocumentAssetPath(source)) return null
  try {
    return await read(source, maxBytes === undefined ? undefined : { maxBytes })
  } catch {
    return null
  }
}

async function readLocalShader(read: ReadAsset, url: string): Promise<string | null> {
  try {
    const data = await readLocalAsset(read, decodeURIComponent(url), MAX_FRAGMENT_SOURCE_LENGTH)
    if (!data || data.byteLength > MAX_FRAGMENT_SOURCE_LENGTH) return null
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return null
  }
}

async function recoverAssets(graph: SceneGraph, read?: ReadAsset): Promise<RecoveredAssets> {
  const images = new Map<string, Uint8Array>()
  const shaders = new Map<string, string>()
  const fonts = new Map<string, SnapshotFont>()
  if (!read) return { images, shaders, fonts, libraries: new Map() }
  const fontPaths = new Set(documentFontDeclarations(graph).map((font) => font.url))
  const unresolved = unresolvedPaths(graph)
  const rootData = graph.getNode(graph.rootId)?.pluginData
  const imports = readPluginData(rootData, OPEN_PENCIL_PLUGIN_DATA.penLibraryImports)
  const [libraries] = await Promise.all([
    recoverPenLibraries(imports, read),
    ...Array.from(fontPaths, async (url) => {
      const font = await readDocumentFontFile(read, url)
      if (font) fonts.set(url, font)
    }),
    ...Array.from(unresolved.images, async (url) => {
      const data = await readPenImageFile(read, url)
      if (data && imageHeader(data)) images.set(url, data)
    }),
    ...Array.from(unresolved.shaders, async (url) => {
      const source = await readLocalShader(read, url)
      if (source?.trim()) shaders.set(url, source)
    })
  ])
  return { images, shaders, fonts, libraries }
}

/** An editable snapshot preview can omit unavailable files once the user reviews its warnings. */
export async function preparePenSnapshot(
  graph: SceneGraph,
  scriptSources: ReadonlyMap<string, string>,
  readAsset?: ReadAsset
): Promise<PenSnapshotResult> {
  const recovered = await recoverAssets(graph, readAsset)
  return createPenSnapshot(graph, scriptSources, recovered)
}

/** Export dependencies beside a relocatable document; JavaScript sources are keyed by node ID. */
export function exportPenSnapshot(
  graph: SceneGraph,
  scriptSources: ReadonlyMap<string, string> = new Map()
): PenSnapshotResult {
  return createPenSnapshot(graph, scriptSources)
}

function packageLibrary(
  file: RecoveredPenLibrary | undefined,
  folder: string,
  source: string,
  assets: ExportAsset[],
  sources: Map<string, string>,
  reportMissing: (kind: PenSnapshotDependency['kind'], source: string) => void
): string {
  const compactPath = `${folder}.lib.pen`
  if (!file) {
    reportMissing('library', source)
    return compactPath
  }
  if (!file.images.length && !file.fonts.length) {
    assets.push({ path: compactPath, content: file.bytes })
    sources.set(compactPath, source)
    return compactPath
  }

  function storeFiles(
    kind: 'image' | 'font',
    files: RecoveredPenLibrary['images'] | RecoveredPenLibrary['fonts']
  ) {
    return new Map(
      files.map((entry, index) => {
        const extension = entry.extension ?? (kind === 'font' ? 'ttf' : 'png')
        const relative = `${kind}s/${index + 1}.${extension}`
        if (entry.bytes) {
          const path = `${folder}/${relative}`
          assets.push({ path, content: entry.bytes })
          sources.set(path, entry.source)
        } else reportMissing(kind, entry.source)
        return [entry.url, relative] as const
      })
    )
  }

  const images = storeFiles('image', file.images)
  const fonts = storeFiles('font', file.fonts)
  const design = mapPenImagePaths(file.design, (url) => images.get(url) ?? url)
  const declaredFonts = parseDocumentFontDeclarations(design.fonts)
  if (declaredFonts.success)
    design.fonts = declaredFonts.output.map((font) => ({
      ...font,
      url: fonts.get(font.url) ?? font.url
    }))
  const path = `${folder}/source.lib.pen`
  assets.push({ path, content: `${JSON.stringify(design, null, 2)}\n` })
  sources.set(path, source)
  return path
}

function createPenSnapshot(
  graph: SceneGraph,
  scriptSources: ReadonlyMap<string, string>,
  recovered?: RecoveredAssets
): PenSnapshotResult {
  const assets: ExportAsset[] = []
  const paths = new Map<string, string>()
  const sources = new Map<string, string>()
  const missingDependencies = new Map<string, PenSnapshotDependency>()
  function reportMissing(kind: PenSnapshotDependency['kind'], source: string) {
    if (!recovered) throw new Error(`Snapshot cannot bundle linked ${kind} sources: ${source}.`)
    missingDependencies.set(`${kind}\0${source}`, { kind, source })
  }
  function asset(
    key: string,
    folder: 'images' | 'shaders' | 'scripts' | 'fonts',
    extension: string,
    content: IOData
  ) {
    const identity = `${folder}\0${key}`
    const existing = paths.get(identity)
    if (existing) return existing
    // Generated paths cannot inherit absolute paths, traversal or collisions from source URLs.
    const path = `${folder}/${assets.length + 1}.${extension}`
    paths.set(identity, path)
    assets.push({ path, content })
    return path
  }
  const snapshotGraph =
    scriptSources.size || recovered ? extractExportGraph(graph, { scope: 'document' }).graph : graph
  for (const node of snapshotGraph.getAllNodes()) {
    const script = scriptOfNode(node)
    if (!script?.uri) continue
    const source = scriptSources.get(node.id)
    if (source === undefined) {
      if (!recovered)
        throw new Error(
          `Snapshot cannot bundle linked Script sources: ${node.name}. Choose its source file first.`
        )
      reportMissing('script', script.uri)
      snapshotGraph.updateNode(node.id, { pluginData: withScript(node, { ...script, uri: '' }) })
      continue
    }
    if (new TextEncoder().encode(source).byteLength > 256_000)
      throw new Error('Snapshot Script sources must be no larger than 256 KB.')
    const path = asset(JSON.stringify([script.uri, source]), 'scripts', 'js', source)
    sources.set(path, script.uri)
    snapshotGraph.updateNode(node.id, { pluginData: withScript(node, { ...script, uri: path }) })
  }
  const penDocument = writePenDocument(snapshotGraph)
  if (penDocument.imports) {
    penDocument.imports = Object.fromEntries(
      Object.entries(penDocument.imports).map(([alias, source], index) => {
        const file = recovered?.libraries.get(alias)
        const path = packageLibrary(
          file,
          `libraries/${index + 1}`,
          source,
          assets,
          sources,
          reportMissing
        )
        return [alias, path]
      })
    )
  }
  const fonts = documentFontDeclarations(snapshotGraph).flatMap((declaration) => {
    const file = recovered?.fonts.get(declaration.url)
    if (!file) {
      reportMissing('font', declaration.url)
      return []
    }
    const path = asset(declaration.url, 'fonts', file.extension, file.bytes)
    sources.set(path, declaration.url)
    return [{ ...declaration, url: path }]
  })
  penDocument.fonts = fonts.length ? fonts : undefined
  function snapshotShader(urlField: unknown, savedSource: string) {
    const url = typeof urlField === 'string' ? urlField : ''
    if (!url && !savedSource) return { url, openPenSource: savedSource }
    const code = savedSource.trim() || recovered?.shaders.get(url)
    if (!code) {
      reportMissing('shader', url)
      return { url: '', openPenSource: '' }
    }
    const path = asset(JSON.stringify([url, code]), 'shaders', 'glsl', code)
    if (url) sources.set(path, url)
    return { url: path, openPenSource: undefined }
  }

  function snapshotPaint(paint: PenPaint): PenPaint[] {
    if (typeof paint !== 'object') return [paint]
    if (paint.type === 'shader' && typeof paint.openPenSource === 'string')
      return [{ ...paint, ...snapshotShader(paint.url, paint.openPenSource) }]
    if (paint.type !== 'image' || typeof paint.url !== 'string') return [paint]

    const source = paint.url
    const match = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=]+)$/.exec(source)
    if (match) return [{ ...paint, url: asset(source, 'images', match[1], toUint8Array(match[2])) }]
    const data = recovered?.images.get(source)
    const header = data && imageHeader(data)
    if (!data || !header) {
      reportMissing('image', source)
      return []
    }
    const path = asset(source, 'images', header.type.slice('image/'.length), data)
    sources.set(path, source)
    return [{ ...paint, url: path }]
  }

  function paints(value: PenOverride['fill']) {
    if (value === undefined) return undefined
    return (Array.isArray(value) ? value : [value]).flatMap(snapshotPaint)
  }

  function visit(node: PenOverride) {
    node.fill = paints(node.fill)
    if (isLegacyStroke(node.stroke)) node.stroke.fill = paints(node.stroke.fill)
    else node.stroke = paints(node.stroke)
    if (node.effect !== undefined) {
      const effects = Array.isArray(node.effect) ? node.effect : [node.effect]
      node.effect = effects.map((effect) =>
        effect.type === 'shader' && typeof effect.openPenSource === 'string'
          ? { ...effect, ...snapshotShader(effect.url, effect.openPenSource) }
          : effect
      )
    }
    for (const child of node.children ?? []) visit(child)
    for (const override of Object.values(node.descendants ?? {})) visit(override)
  }
  for (const node of penDocument.children) visit(node)
  return {
    format: 'pen',
    mimeType: 'application/json',
    extension: 'pen',
    encoding: 'utf8',
    data: `${JSON.stringify(penDocument, null, 2)}\n`,
    assets,
    sources,
    missingDependencies: [...missingDependencies.values()]
  }
}
