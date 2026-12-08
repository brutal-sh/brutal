import * as v from 'valibot'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { ICON_NAME } from '@open-pencil/scene-graph/icons'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  parseDocumentFontDeclarations,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'

import { iconName, iconOptions } from './assets'
import { PenImportError, assertPenCompatible } from './compatibility'
import { createPathNetworkBuilder } from './geometry'
import { removeUnusedIconComponents } from './icons'
import { createImageStore } from './images'
import { inAncestorThemes, populateInstances } from './instances'
import {
  assertLinkedInstances,
  installLibraryDefinitions,
  withPenLibraries,
  type PenLinkedLibraries
} from './libraries'
import {
  createSceneNodeSteps,
  redrawIconAtLaidOutSize,
  type Build,
  type PenIconSource
} from './nodes'
import { legacyPromptNote } from './notes/legacy-prompt'
import { normalizeNoteReferences } from './notes/normalize'
import { placeLayers } from './placement'
import {
  PEN_PAGED_VERSION,
  penFileSchema,
  type PenDocument,
  type PenNode,
  type PenOverride
} from './schema'
import { installPenSlots } from './slots'
import { knownPenVariables } from './unavailable-library'
import { buildVarContext } from './variables'

/** Options for reading a document. */
export interface PenReadOptions {
  /**
   * Lays out the graph's auto layout and text, as `layoutAuthoredNodes` in Core does. Turned and
   * mirrored layers are placed after it, since where they land depends on their final size.
   */
  layout?(graph: SceneGraph): void
  /** The image files the document's paints name, by their URL in it; see `penAssets`. */
  images?: ReadonlyMap<string, Uint8Array>
  /** Definitions resolved by the host from the document's relative library imports. */
  libraries?: PenLinkedLibraries
  /** GLSL sources loaded by the host, keyed by the shader URL. */
  shaders?: ReadonlyMap<string, string>
  /** Where icon glyphs come from; icons are empty frames without it. */
  icons?: PenIconSource
}

function collectComponents(nodes: PenNode[], components: Map<string, PenNode>): void {
  for (const node of nodes) {
    if (node.reusable) components.set(node.id, node)
    if (node.children) collectComponents(node.children, components)
  }
}

/** Whether a group sits in an auto layout's flow, where fitting it changes the layout. */
function groupsInFlow(graph: SceneGraph, groupIds: Iterable<string>): boolean {
  for (const id of groupIds) {
    const group = graph.getNode(id)
    const parent = group?.parentId ? graph.getNode(group.parentId) : undefined
    if (parent && parent.layoutMode !== 'NONE') return true
  }
  return false
}

/**
 * Draws each path in its box once boxes have their final size, which fill and fit sizing only give
 * once laid out, and redraws each icon laying out sized.
 */
function* drawAtFinalSize(
  build: Build,
  laidOut: boolean,
  pathSizes?: Map<string, Pick<SceneNode, 'width' | 'height'>>
): Generator<void> {
  let pathNetwork: ReturnType<typeof createPathNetworkBuilder> | undefined
  for (const [id, pen] of build.effective) {
    const node = build.graph.getNode(id)
    if (!node) continue
    if (pen.type === 'path') {
      const previous = pathSizes?.get(id)
      if (
        !previous ||
        !Object.is(previous.width, node.width) ||
        !Object.is(previous.height, node.height)
      ) {
        pathNetwork ??= createPathNetworkBuilder(build.effective.values())
        const network = pathNetwork(pen, node.width, node.height)
        if (network) {
          node.vectorNetwork = network
          pathSizes?.set(id, { width: node.width, height: node.height })
        }
      }
    } else if (pen.type === 'icon' && laidOut) {
      // In the themes the icon was read in, which its colour and glyph may take variables from.
      inAncestorThemes(build, node, () => {
        const leave = pen.theme ? build.ctx.enterTheme(pen.theme) : undefined
        try {
          redrawIconAtLaidOutSize(node, pen, build)
        } finally {
          leave?.()
        }
      })
    }
    yield
  }
}

function* layOutLayers(build: Build, options: PenReadOptions): Generator<void> {
  const { graph, groupIds, placements } = build
  options.layout?.(graph)
  // Fitting a group can reflow surrounding layers. Preserve the geometry of unchanged paths.
  const pathSizes =
    options.layout && groupsInFlow(graph, groupIds)
      ? new Map<string, Pick<SceneNode, 'width' | 'height'>>()
      : undefined
  yield* drawAtFinalSize(build, options.layout !== undefined, pathSizes)
  placeLayers(graph, placements, [...groupIds])
  if (options.layout && groupsInFlow(graph, groupIds)) {
    options.layout(graph)
    yield* drawAtFinalSize(build, true, pathSizes)
  }
}

const LEGACY_ICON_FIELDS = new Set([
  'id',
  'type',
  'name',
  'x',
  'y',
  'width',
  'height',
  'fill',
  'enabled',
  'opacity',
  'rotation',
  'flipX',
  'flipY',
  'layoutPosition',
  'theme',
  'iconFontFamily',
  'iconFontName',
  'weight'
])

/** Legacy font glyphs inherit the normal text weight when the file leaves weight out. */
const LEGACY_MATERIAL_WEIGHT = 400

/**
 * The legacy and current formats use the same named drawing for Lucide and Material Symbols.
 * Keep other font glyphs and text-specific styling on their text path.
 */
function normalizeLegacyIcon(node: PenOverride): void {
  const { iconFontFamily: library, iconFontName: glyph, weight } = node
  if (
    node.type !== 'icon_font' ||
    !library ||
    !glyph ||
    node.width === undefined ||
    node.height === undefined ||
    !Object.keys(node).every((field) => LEGACY_ICON_FIELDS.has(field))
  )
    return

  if (library === 'lucide') {
    if (!/^[a-z0-9-]+$/.test(glyph) || weight !== undefined) return
  } else {
    const name = iconName(library, glyph)
    if (!name || !ICON_NAME.test(name) || !iconOptions(library, undefined)) return
    if (weight !== undefined && (typeof weight !== 'number' || weight < 100 || weight > 700)) return
    node.weight = weight ?? LEGACY_MATERIAL_WEIGHT
  }

  node.type = 'icon'
  node.library = library
  node.icon = glyph
  node.name ??= glyph
  delete node.iconFontName
  delete node.iconFontFamily
}

function normalizeLegacyIcons(node: PenOverride): void {
  normalizeLegacyIcon(node)
  for (const child of node.children ?? []) normalizeLegacyIcons(child)
  for (const override of Object.values(node.descendants ?? {})) normalizeLegacyIcons(override)
}

/** A `.pen` document's JSON, validated; throws for text that is not one. */
export function parsePenDocument(json: string): PenDocument {
  const parsed = v.safeParse(penFileSchema, json)
  if (!parsed.success) {
    throw new Error(`Not a .pen document: ${v.summarize(parsed.issues)}`)
  }
  for (const node of parsed.output.children) normalizeLegacyIcons(node)
  return parsed.output
}

/** Builds the scene graph of a document `parsePenDocument` read. */
export function buildPenGraph(source: PenDocument, options: PenReadOptions = {}): SceneGraph {
  const graph = new SceneGraph()
  for (const _ of buildPenGraphSteps(graph, source, options)) {
    // Synchronous readers do not need to yield back to the host.
  }
  return graph
}

interface PenReadScheduling {
  signal?: AbortSignal
  yieldToHost: () => Promise<void>
}

const PEN_READ_SLICE_MS = 12

/** Builds the same private graph, yielding between layers and path geometry on interactive reads. */
export async function buildPenGraphInSlices(
  source: PenDocument,
  options: PenReadOptions,
  { signal, yieldToHost }: PenReadScheduling
): Promise<SceneGraph> {
  signal?.throwIfAborted()
  await yieldToHost()
  signal?.throwIfAborted()
  const graph = new SceneGraph()
  let deadline = performance.now() + PEN_READ_SLICE_MS
  for (const _ of buildPenGraphSteps(graph, source, options)) {
    if (performance.now() < deadline) continue
    await yieldToHost()
    signal?.throwIfAborted()
    deadline = performance.now() + PEN_READ_SLICE_MS
  }
  return graph
}

function penFilePluginData(
  doc: PenDocument,
  imports: PenDocument['imports'],
  libraries: PenLinkedLibraries | undefined
) {
  const fonts = parseDocumentFontDeclarations(doc.fonts)
  let pluginData = withPluginData([], OPEN_PENCIL_PLUGIN_DATA.penFileToken, doc.fileToken)
  if (doc.version === PEN_PAGED_VERSION)
    pluginData = withPluginData(
      pluginData,
      OPEN_PENCIL_PLUGIN_DATA.penSchemaVersion,
      PEN_PAGED_VERSION
    )
  if (imports)
    pluginData = withPluginData(pluginData, OPEN_PENCIL_PLUGIN_DATA.penLibraryImports, imports)
  if (libraries?.unavailable.size) {
    pluginData = withPluginData(
      pluginData,
      OPEN_PENCIL_PLUGIN_DATA.penMissingLibraryImports,
      Object.fromEntries(libraries.unavailable)
    )
  }
  const unavailableVariables = libraries?.unavailableContent?.variables
  if (unavailableVariables && Object.keys(unavailableVariables).length) {
    pluginData = withPluginData(
      pluginData,
      OPEN_PENCIL_PLUGIN_DATA.penMissingLibraryVariables,
      unavailableVariables
    )
  }
  if (fonts.success && fonts.output.length) {
    pluginData = withPluginData(
      pluginData,
      OPEN_PENCIL_PLUGIN_DATA.documentFontDeclarations,
      fonts.output
    )
  }
  if (libraries && Object.keys(libraries.fonts).length)
    pluginData = withPluginData(
      pluginData,
      OPEN_PENCIL_PLUGIN_DATA.penLibraryFontDeclarations,
      libraries.fonts
    )
  return pluginData
}

function* createAuthoredPages(
  build: Build,
  version: PenDocument['version'],
  authored: PenNode[]
): Generator<void> {
  const { graph } = build
  if (version !== PEN_PAGED_VERSION) {
    const page = graph.addPage('Page 1')
    for (const child of authored) yield* createSceneNodeSteps(child, page.id, build)
    return
  }

  for (const [index, sourcePage] of authored.entries()) {
    if (graph.isEntityIdTaken(sourcePage.id))
      throw new PenImportError([
        {
          code: 'unsupported-field',
          path: `/children/${index}/id`,
          message: 'Page ID conflicts with an existing entity.',
          nodeId: sourcePage.id
        }
      ])
    graph.createNodeWithId(sourcePage.id, 'CANVAS', graph.rootId, {
      name: sourcePage.name ?? `Page ${index + 1}`,
      width: 0,
      height: 0
    })
  }
  for (const sourcePage of authored) {
    for (const child of sourcePage.children ?? []) {
      yield* createSceneNodeSteps(child, sourcePage.id, build)
    }
  }
}

function* buildPenGraphSteps(
  graph: SceneGraph,
  source: PenDocument,
  options: PenReadOptions
): Generator<void> {
  const imports = options.libraries ? source.imports : undefined
  const linkedDefinitionCount = options.libraries?.definitions.length ?? 0
  let doc = options.libraries ? withPenLibraries(source, options.libraries) : source
  const authoredCount = doc.children.length - linkedDefinitionCount
  assertPenCompatible(doc, linkedDefinitionCount)
  doc = normalizeNoteReferences({
    ...doc,
    children: doc.children.map((node, index) =>
      index < authoredCount ? (legacyPromptNote(node, doc.version) ?? node) : node
    )
  })
  const pluginData = penFilePluginData(doc, imports, options.libraries)
  if (pluginData.length) graph.updateNode(graph.rootId, { pluginData })

  for (const page of graph.getPages(true)) {
    graph.deleteNode(page.id)
  }

  const build: Build = {
    graph,
    ctx: buildVarContext(
      graph,
      { ...source, variables: knownPenVariables(source, options.libraries?.unavailableContent) },
      options.libraries?.variableSources
    ),
    images: createImageStore(graph, options.images, options.shaders),
    icons: options.icons,
    components: new Map(),
    unavailableLibraries: options.libraries?.unavailable ?? new Map(),
    unavailableLayers: options.libraries?.unavailableContent?.layers,
    effective: new Map(),
    instances: new Map(),
    placements: new Map(),
    groupIds: new Set(),
    iconComponents: new Map(),
    iconPageId: null,
    replaced: new Set()
  }
  collectComponents(doc.children, build.components)

  yield* createAuthoredPages(build, doc.version, doc.children.slice(0, authoredCount))
  installLibraryDefinitions(build, doc.children.slice(authoredCount))
  installPenSlots(build)
  populateInstances(build)
  if (imports) assertLinkedInstances(build, imports)

  yield* layOutLayers(build, options)
  removeUnusedIconComponents(build)

  if (graph.getPages(true).length === 0) {
    graph.addPage('Page 1')
  }
}

export function parsePenFile(json: string, options: PenReadOptions = {}): SceneGraph {
  return buildPenGraph(parsePenDocument(json), options)
}

export async function readPenFile(file: File, options?: PenReadOptions): Promise<SceneGraph> {
  return parsePenFile(await file.text(), options)
}
