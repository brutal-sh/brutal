import { pick } from 'es-toolkit/object'
import * as v from 'valibot'

import type {
  AxisSizingMode,
  LayoutMode,
  LayoutSizing,
  NodeType,
  SceneGraph,
  SceneNode
} from '@open-pencil/scene-graph'
import { fillSizingFields } from '@open-pencil/scene-graph/layout'
import { OPEN_PENCIL_PLUGIN_DATA, withPluginData } from '@open-pencil/scene-graph/plugin-data'
import type { Color } from '@open-pencil/scene-graph/primitives'
import { SCRIPT_INPUT_BINDING_PREFIX, withScript } from '@open-pencil/scene-graph/scripts'

import { convertEffects } from './effects'
import { ellipseArc } from './geometry'
import { drawIcon, insideComponent, useIconComponent } from './icons'
import type { PenImages } from './images'
import {
  applyCornerRadius,
  applyPadding,
  mapAlignItems,
  mapJustifyContent,
  mapLayoutMode,
  parseSize
} from './layout'
import { PEN_FONT_SCOPE, type FontScopedPen } from './library-font-scope'
import { readPenMetadata } from './metadata'
import { readNote } from './notes'
import { applyStroke, convertPaints, strokeFields } from './paints'
import { isPlain, type PenPlacement } from './placement'
import { penBrowserSchema, type PenNode, type PenOverride } from './schema'
import { applyTextProps } from './text'
import { unavailableLibraryAlias, type UnavailablePenContent } from './unavailable-library'
import { bindIfVar, isVarRef, resolveBoolean, resolveNumber, type VarContext } from './variables'

/** Where icon glyphs come from, as the host loaded them. */
export interface PenIconSource {
  /**
   * Draws the icon `name` into the frame, `size` square at its origin, painted `color` where the
   * icon takes its colour and drawn with `options` where its set has them. False when the source
   * does not have it.
   */
  draw(
    graph: SceneGraph,
    frameId: string,
    name: string,
    size: number,
    color: Color,
    options?: Record<string, number>
  ): boolean
}

/** What reading one document builds up. */
export interface Build {
  graph: SceneGraph
  ctx: VarContext
  images: PenImages
  icons: PenIconSource | undefined
  /** Reusable nodes by their pen.dev ID. */
  components: Map<string, PenNode>
  unavailableLibraries: ReadonlyMap<string, string>
  unavailableLayers: UnavailablePenContent['layers'] | undefined
  /** The pen.dev fields each layer was built from, its instance's and overrides' merged in. */
  effective: Map<string, PenNode>
  /** Instances in reading order, with the `ref` node that made each. */
  instances: Map<string, PenNode>
  /** pen.dev's placement of each turned or mirrored layer, and of every group. */
  placements: Map<string, PenPlacement>
  /** Groups in reading order. */
  groupIds: Set<string>
  /** The components icons in components are instances of, by glyph and size. */
  iconComponents: Map<string, string>
  /** The page those components are on, added with the first one. */
  iconPageId: string | null
  /** Layers whose children an override replaced, whose instances are detached. */
  replaced: Set<string>
}

function penPlacement(pen: PenOverride, ctx: VarContext): PenPlacement {
  return {
    x: pen.x ?? 0,
    y: pen.y ?? 0,
    rotation: resolveNumber(pen.rotation, ctx),
    flipX: resolveBoolean(pen.flipX, ctx, false),
    flipY: resolveBoolean(pen.flipY, ctx, false)
  }
}

export function isLinkedComponent(
  pen: PenNode | undefined
): pen is PenNode & { type: 'frame' | 'script' | 'note' } {
  return pen?.type === 'frame' || pen?.type === 'script' || pen?.type === 'note'
}

function sceneType(pen: PenNode): NodeType {
  if (isLinkedComponent(pen)) return pen.reusable ? 'COMPONENT' : 'FRAME'
  if (pen.type === 'rectangle') return 'RECTANGLE'
  if (pen.type === 'ellipse') return 'ELLIPSE'
  if (pen.type === 'polygon') return 'POLYGON'
  if (pen.type === 'group') return 'GROUP'
  if (pen.type === 'text' || pen.type === 'icon_font') return 'TEXT'
  if (pen.type === 'path') return 'VECTOR'
  if (pen.type === 'line') return 'LINE'
  return 'FRAME'
}

function resolveSizing(pen: PenNode, ctx: VarContext) {
  const isTextLike = pen.type === 'text' || pen.type === 'icon_font'
  let defaultSize = 100
  if (isTextLike) defaultSize = 20
  else if (pen.type === 'script') defaultSize = 200
  const defaultW = isTextLike && pen.width === undefined ? 0 : defaultSize
  const w = parseSize(pen.width, defaultW, ctx)
  const h = parseSize(pen.height, defaultSize, ctx)
  const layout = mapLayoutMode(pen)

  if (pen.width === undefined && layout !== 'NONE') w.sizing = 'HUG'
  if (pen.height === undefined && layout !== 'NONE') h.sizing = 'HUG'

  return { w, h, layout, isTextLike }
}

function applyAutoLayout(
  node: SceneNode,
  layoutMode: LayoutMode,
  pen: PenNode,
  widthSizing: LayoutSizing,
  heightSizing: LayoutSizing,
  ctx: VarContext
): void {
  node.layoutMode = layoutMode
  node.primaryAxisAlign = mapJustifyContent(pen.justifyContent)
  node.counterAxisAlign = mapAlignItems(pen.alignItems)
  node.itemSpacing = resolveNumber(pen.gap, ctx)
  bindIfVar(node, 'itemSpacing', pen.gap, ctx)
  node.strokesIncludedInLayout = pen.layoutIncludeStroke ?? false

  // Fill is the child's grow or stretch, set with its parent; the frame itself stays fixed.
  const own = (sizing: LayoutSizing): AxisSizingMode => (sizing === 'HUG' ? 'HUG' : 'FIXED')
  if (layoutMode === 'VERTICAL') {
    node.primaryAxisSizing = own(heightSizing)
    node.counterAxisSizing = own(widthSizing)
  } else {
    node.primaryAxisSizing = own(widthSizing)
    node.counterAxisSizing = own(heightSizing)
  }
}

function drawIconLayer(node: SceneNode, pen: PenNode, build: Build): void {
  const references = {
    library: isVarRef(pen.library) ? pen.library : undefined,
    icon: isVarRef(pen.icon) ? pen.icon : undefined,
    weight: isVarRef(pen.weight) ? pen.weight : undefined
  }
  node.pluginData = withPluginData(
    node.pluginData,
    OPEN_PENCIL_PLUGIN_DATA.penIconReferences,
    Object.values(references).some((value) => value !== undefined) ? references : undefined
  )
  if (node.type === 'INSTANCE') useIconComponent(node, pen, build)
  else drawIcon(node, pen, build)
}

/**
 * Draws a filling or fitting icon again at its laid-out size, which reading it could only guess.
 * Drawing takes the icon's colour from its fill and moves it to the glyph, so the fill is read again.
 */
export function redrawIconAtLaidOutSize(node: SceneNode, pen: PenNode, build: Build): void {
  const { w, h } = resolveSizing(pen, build.ctx)
  if (w.sizing === 'FIXED' && h.sizing === 'FIXED') return
  node.fills = convertPaints(pen.fill, 'fills', build.ctx, node, build.images)
  drawIconLayer(node, pen, build)
}

/**
 * Sets every field a layer takes from its pen.dev fields, so a layer copied from a component can be
 * given its overrides by applying its merged fields again. Turned and mirrored layers are built
 * upright and placed once laid out.
 */
// eslint-disable-next-line complexity -- .pen node mapping touches many format-specific fields
export function applyPenProperties(
  node: SceneNode,
  pen: FontScopedPen<PenNode>,
  build: Build
): void {
  const { graph, ctx } = build
  const { w, h, layout, isTextLike } = resolveSizing(pen, ctx)
  const parentLayout = (node.parentId && graph.getNode(node.parentId)?.layoutMode) || 'NONE'
  // Keep the authored position in freeform frames so enabling layout later respects it.
  const absolute = pen.layoutPosition === 'absolute'
  const flowLayout = absolute ? 'NONE' : parentLayout
  // A linked instance outside layout has no parent allocation for a bare Fill axis.
  // Pen renders it at zero until a fallback is authored or the instance enters a flow.
  const unallocatedInstance = node.type === 'INSTANCE' && flowLayout === 'NONE'
  const width = unallocatedInstance && pen.width === 'fill_container' ? 0 : w.value
  const height = unallocatedInstance && pen.height === 'fill_container' ? 0 : h.value
  const widthHugFallback =
    w.fitContentFallback ?? (layout === 'NONE' && w.sizing === 'HUG' ? w.value : undefined)
  const heightHugFallback =
    h.fitContentFallback ?? (layout === 'NONE' && h.sizing === 'HUG' ? h.value : undefined)

  Object.assign(node, {
    name: pen.name ?? (pen.type === 'icon_font' ? (pen.iconFontName ?? 'Icon') : pen.type),
    x: pen.x ?? 0,
    y: pen.y ?? 0,
    rotation: 0,
    flipX: false,
    flipY: false,
    width,
    height,
    minWidth: null,
    minHeight: null,
    visible: resolveBoolean(pen.enabled, ctx),
    opacity: resolveNumber(pen.opacity, ctx, 1),
    clipsContent: resolveBoolean(pen.clip, ctx, false),
    layoutPositioning: absolute ? 'ABSOLUTE' : 'AUTO',
    layoutGrow: 0,
    layoutAlignSelf: 'AUTO',
    boundVariables: {},
    variableModes: pen.theme ? ctx.selectedModes(pen.theme) : {}
  } satisfies Partial<SceneNode>)
  if (pen.type === 'script') {
    node.pluginData = withScript(node, { uri: pen.scriptUri ?? '', inputs: pen.inputs ?? {} })
    for (const [name, value] of Object.entries(pen.inputs ?? {}))
      bindIfVar(node, `${SCRIPT_INPUT_BINDING_PREFIX}${name}`, value, ctx)
  }
  node.pluginData = withPluginData(
    node.pluginData,
    OPEN_PENCIL_PLUGIN_DATA.nodeContext,
    pen.context
  )
  node.pluginData = withPluginData(
    node.pluginData,
    OPEN_PENCIL_PLUGIN_DATA.hugFallback,
    widthHugFallback !== undefined || heightHugFallback !== undefined
      ? { HORIZONTAL: widthHugFallback, VERTICAL: heightHugFallback }
      : undefined
  )
  bindIfVar(node, 'visible', pen.enabled, ctx)
  bindIfVar(node, 'opacity', pen.opacity, ctx)
  bindIfVar(node, 'width', pen.width, ctx)
  bindIfVar(node, 'height', pen.height, ctx)

  node.layoutMode = 'NONE'
  if (layout !== 'NONE') {
    const widthSizing = flowLayout === 'NONE' && w.sizing === 'FILL' ? 'FIXED' : w.sizing
    const heightSizing = flowLayout === 'NONE' && h.sizing === 'FILL' ? 'FIXED' : h.sizing
    applyAutoLayout(node, layout, pen, widthSizing, heightSizing, ctx)
  }
  node.pluginData = withPluginData(
    node.pluginData,
    OPEN_PENCIL_PLUGIN_DATA.mainAxisDistribution,
    pen.justifyContent === 'space_around' ? 'SPACE_AROUND' : undefined
  )
  node.pluginData = withPluginData(
    node.pluginData,
    OPEN_PENCIL_PLUGIN_DATA.mainAxisGapMode,
    layout !== 'NONE' && pen.justifyContent === 'space_between' ? 'MINIMUM' : undefined
  )

  const placement = penPlacement(pen, ctx)
  if (pen.type === 'group') build.groupIds.add(node.id)
  if (pen.type === 'group' || !isPlain(placement)) build.placements.set(node.id, placement)
  else build.placements.delete(node.id)

  node.fills = convertPaints(pen.fill, 'fills', ctx, node, build.images)
  applyStroke(node, strokeFields(pen), ctx, build.images)
  node.effects = convertEffects(pen.effect, ctx, build.images)
  applyCornerRadius(node, pen.cornerRadius, ctx)
  applyPadding(node, pen.padding, ctx)
  node.pluginData = withPluginData(
    node.pluginData,
    OPEN_PENCIL_PLUGIN_DATA.paddingMode,
    Array.isArray(pen.padding) && pen.padding.length === 4 ? 'INDIVIDUAL' : undefined
  )

  // Text without a width resizes to its content, which laying out the document measures.
  if (isTextLike) {
    applyTextProps(node, pen, ctx)
    node.pluginData = withPluginData(
      node.pluginData,
      OPEN_PENCIL_PLUGIN_DATA.penLibraryFontScope,
      pen[PEN_FONT_SCOPE]
    )
  }

  if (pen.type === 'icon') drawIconLayer(node, pen, build)
  if (pen.type === 'ellipse') node.arcData = ellipseArc(pen, ctx)
  if (pen.type === 'polygon') node.pointCount = Math.max(3, resolveNumber(pen.polygonCount, ctx, 3))

  if (flowLayout !== 'NONE') {
    if (w.sizing === 'FILL') Object.assign(node, fillSizingFields(flowLayout, 'HORIZONTAL'))
    if (h.sizing === 'FILL') Object.assign(node, fillSizingFields(flowLayout, 'VERTICAL'))
  }
  node.pluginData = withPluginData(
    node.pluginData,
    OPEN_PENCIL_PLUGIN_DATA.deferredFill,
    flowLayout === 'NONE' && (w.sizing === 'FILL' || h.sizing === 'FILL')
      ? { HORIZONTAL: w.sizing === 'FILL', VERTICAL: h.sizing === 'FILL' }
      : undefined
  )
  build.effective.set(node.id, pen)
  if (pen.type === 'note' && node.type !== 'INSTANCE') readNote(node, pen, build)
}

/**
 * The fields an instance draws with: its component's, with the `ref` node's own replacing them one
 * by one, as pen.dev reads them. A theme on both merges axis by axis.
 */
function instanceFields(ref: PenNode, component: PenNode | undefined): PenNode {
  const { ref: _ref, type: _type, descendants: _descendants, children: _children, ...own } = ref
  if (!component) return { ...own, type: 'frame' }
  const {
    id: _id,
    reusable: _reusable,
    children: _componentChildren,
    descendants: _componentDescendants,
    ...inherited
  } = component
  const theme = component.theme || ref.theme ? { ...component.theme, ...ref.theme } : undefined
  return { ...inherited, ...own, theme, name: ref.name ?? component.name }
}

/** Resolve inherited fields while keeping the immediate authored source as a separate link. */
export function reusableRefFields(
  component: PenNode | undefined,
  components: ReadonlyMap<string, PenNode>
): PenNode | undefined {
  const lineage: PenNode[] = []
  const seen = new Set<string>()
  let source = component
  while (source?.type === 'ref') {
    if (seen.has(source.id)) return undefined
    seen.add(source.id)
    lineage.push(source)
    source = source.ref ? components.get(source.ref) : undefined
  }
  if (!source) return undefined
  return lineage.reduceRight((base, ref) => instanceFields(ref, base), source)
}

function createMissingLibraryPlaceholder(
  pen: PenNode,
  parentId: string,
  build: Build
): string | undefined {
  const deferred = build.unavailableLayers?.get(pen.id)
  const missingAlias =
    deferred?.alias ??
    (pen.type === 'ref' ? unavailableLibraryAlias(pen.ref, build.unavailableLibraries) : undefined)
  const authored = deferred?.authored ?? pen
  const source = missingAlias && build.unavailableLibraries.get(missingAlias)
  if (missingAlias && source) {
    const node = build.graph.createNode('FRAME', parentId, { id: pen.id, locked: true })
    applyPenProperties(
      node,
      {
        id: pen.id,
        type: 'frame',
        name: authored.name ?? authored.ref,
        x: authored.x,
        y: authored.y,
        width: typeof authored.width === 'number' ? authored.width : undefined,
        height: typeof authored.height === 'number' ? authored.height : undefined,
        layout: 'none',
        layoutPosition: authored.layoutPosition,
        fill: '#A2A8B033',
        stroke: '#A2A8B0',
        strokeWidth: 1
      },
      build
    )
    node.pluginData = withPluginData(
      node.pluginData,
      OPEN_PENCIL_PLUGIN_DATA.penMissingLibraryReference,
      {
        alias: missingAlias,
        source,
        dependency: deferred ? 'layer-values' : undefined,
        reference: authored
      }
    )
    return node.id
  }
  return undefined
}

/** Builds a layer and its children in the layer's theme, merged over its parent's. */
export function createSceneNode(pen: PenNode, parentId: string, build: Build): string | null {
  const steps = createSceneNodeSteps(pen, parentId, build)
  let next = steps.next()
  while (!next.done) next = steps.next()
  return next.value
}

function* createSceneChildSteps(
  pen: PenNode,
  component: PenNode | undefined,
  parentId: string,
  build: Build
): Generator<void> {
  const children = pen.type === 'ref' ? component?.children : pen.children
  for (const child of children ?? []) {
    yield* createSceneNodeSteps(
      pen.type === 'ref' ? { ...child, id: `${pen.id}/${child.id}` } : child,
      parentId,
      build
    )
  }
}

export function* createSceneNodeSteps(
  pen: PenNode,
  parentId: string,
  build: Build
): Generator<void, string | null> {
  if (pen.type === 'prompt') return null
  const placeholder = createMissingLibraryPlaceholder(pen, parentId, build)
  if (placeholder) {
    yield
    return placeholder
  }
  const component = pen.type === 'ref' && pen.ref ? build.components.get(pen.ref) : undefined
  const inherited = reusableRefFields(component, build.components)
  const instanceOf = pen.type === 'ref' && isLinkedComponent(inherited) ? component : undefined
  const fields = pen.type === 'ref' ? instanceFields(pen, inherited) : pen
  const iconInstance = fields.type === 'icon' && insideComponent(build.graph, parentId)
  const leaveTheme = fields.theme ? build.ctx.enterTheme(fields.theme) : undefined
  try {
    const type = instanceOf || iconInstance ? 'INSTANCE' : sceneType(fields)
    const node = build.graph.createNode(type, parentId, { id: pen.id })
    if (fields.type === 'browser') {
      const browser = v.parse(penBrowserSchema, fields)
      const viewport = pick(browser, ['scrollX', 'scrollY', 'zoom', 'deviceId'])
      const data = withPluginData(
        node.pluginData,
        OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl,
        browser.url
      )
      build.graph.updateNode(node.id, {
        name: browser.name ?? browser.title ?? 'Browser',
        x: browser.x ?? 0,
        y: browser.y ?? 0,
        width: browser.width,
        height: browser.height,
        pluginData: withPluginData(
          data,
          OPEN_PENCIL_PLUGIN_DATA.canvasBrowserViewport,
          Object.keys(viewport).length ? viewport : undefined
        )
      })
      yield
      return node.id
    }
    applyPenProperties(node, fields, build)
    readPenMetadata(node, pen.metadata)
    yield
    if (instanceOf) {
      build.graph.updateNode(node.id, {
        componentId: instanceOf.id,
        pluginData: withPluginData(
          node.pluginData,
          OPEN_PENCIL_PLUGIN_DATA.reusableInstance,
          pen.reusable === true ? true : undefined
        )
      })
      build.instances.set(node.id, pen)
    } else {
      yield* createSceneChildSteps(pen, component, node.id, build)
    }
    return node.id
  } finally {
    leaveTheme?.()
  }
}
