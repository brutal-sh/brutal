import { isEqual } from 'es-toolkit'
import * as v from 'valibot'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { colorToHex8 } from '@open-pencil/scene-graph/color'
import { getNodeLocalMatrix } from '@open-pencil/scene-graph/coordinate'
import { noteOfNode } from '@open-pencil/scene-graph/generated'
import { readIcon } from '@open-pencil/scene-graph/icons'
import { authoredLayoutSizing, layoutJustification } from '@open-pencil/scene-graph/layout'
import Matrix from '@open-pencil/scene-graph/matrix'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  hasPluginData,
  readPluginData,
  withoutPluginData
} from '@open-pencil/scene-graph/plugin-data'
import { scriptOfNode } from '@open-pencil/scene-graph/scripts'
import { vectorNetworkPaths } from '@open-pencil/scene-graph/vector-network'

import { writePenMetadata } from '../metadata'
import {
  PEN_PAGED_VERSION,
  penNodeSchema,
  penVariablesSchema,
  type PenDocument,
  type PenNode,
  type PenVariable
} from '../schema'
import { hasCanvasBrowser, writeBrowser } from './browser'
import {
  documentDiagnostics,
  nodeDiagnostics,
  PenExportError,
  type PenExportDiagnostic
} from './diagnostics'
import { writeEffects } from './effects'
import {
  generatedIconSources,
  iconForExport,
  isGeneratedIconDefinition,
  isPenIconInstance
} from './icons'
import { writeInstance } from './instances'
import { finishNote } from './notes'
import { writePaints, type ImageURL } from './paints'
import { createSlotWriter } from './slots'
import { writeText } from './text'
import { writeVariables } from './variables'

const TYPES: Partial<Record<SceneNode['type'], string>> = {
  FRAME: 'frame',
  COMPONENT: 'frame',
  RECTANGLE: 'rectangle',
  ROUNDED_RECTANGLE: 'rectangle',
  ELLIPSE: 'ellipse',
  POLYGON: 'polygon',
  GROUP: 'group',
  TEXT: 'text',
  VECTOR: 'path',
  LINE: 'line'
}
const ALIGN = {
  MIN: 'start',
  CENTER: 'center',
  MAX: 'end',
  SPACE_BETWEEN: 'space_between',
  SPACE_AROUND: 'space_around',
  STRETCH: 'start'
} as const
const CAPS = { NONE: 'butt', ROUND: 'round', SQUARE: 'square' } as const
const STROKE_ALIGNMENT = { INSIDE: 'inner', CENTER: 'center', OUTSIDE: 'outer' } as const

function penNodeType(node: SceneNode): string | undefined {
  if (noteOfNode(node)) return 'note'
  if (scriptOfNode(node)) return 'script'
  if (node.type === 'INSTANCE') return 'frame'
  return TYPES[node.type]
}

function includesNote(node: PenNode): boolean {
  if (node.type === 'note') return true
  return node.children?.some(includesNote) ?? false
}

function canWriteHeldConditions(
  definition: PenVariable,
  themes: NonNullable<PenDocument['themes']>,
  imports: PenDocument['imports']
): boolean {
  if (!Array.isArray(definition.value)) return true
  return definition.value.every((entry) =>
    Object.entries(entry.theme ?? {}).every(([axis, value]) => {
      const delimiter = axis.indexOf(':')
      return (
        themes[axis]?.includes(value) ||
        (delimiter > 0 && Object.hasOwn(imports ?? {}, axis.slice(0, delimiter)))
      )
    })
  )
}

/**
 * A bounded editable .pen interchange document, not a native save replacement.
 * Throws structured diagnostics before returning any output if content is unsupported.
 */
export function writePenDocument(
  graph: SceneGraph,
  imageURL?: ImageURL,
  target: 'pen' | 'brut' = 'pen'
): PenDocument {
  const rootData = graph.getNode(graph.rootId)?.pluginData
  const { sourcePages, iconDefinitions } = generatedIconSources(graph)
  const pages = graph.getPages().filter((page) => !sourcePages.has(page.id))
  const paged =
    pages.length > 1 ||
    readPluginData(rootData, OPEN_PENCIL_PLUGIN_DATA.penSchemaVersion) === PEN_PAGED_VERSION ||
    pages.some((page) => graph.getChildren(page.id).some(hasCanvasBrowser))
  const diagnostics = documentDiagnostics(graph, paged, sourcePages)
  const imports = readPluginData(rootData, OPEN_PENCIL_PLUGIN_DATA.penLibraryImports)
  const missingImports = readPluginData(rootData, OPEN_PENCIL_PLUGIN_DATA.penMissingLibraryImports)
  const slots = createSlotWriter(graph, diagnostics)
  const variableContext = writeVariables(graph, diagnostics)
  const add = (
    node: SceneNode,
    path: string,
    message: string,
    supportedTarget?: PenExportDiagnostic['supportedTarget']
  ) =>
    diagnostics.push({
      nodeId: node.id,
      path,
      message,
      ...(supportedTarget && { supportedTarget })
    })

  const paints = (node: SceneNode, fills: SceneNode['fills'], path: string) =>
    writePaints(graph, fills, path, (at, message) => add(node, at, message), node, imageURL)

  function size(node: SceneNode, axis: 'HORIZONTAL' | 'VERTICAL'): number | string {
    const value = axis === 'HORIZONTAL' ? node.width : node.height
    const sizing = authoredLayoutSizing(graph, node, axis)
    if (sizing === 'FILL') return `fill_container(${value})`
    if (sizing === 'HUG') return `fit_content(${value})`
    return value
  }

  function compactPadding(value: PenNode['padding']): PenNode['padding'] {
    if (!Array.isArray(value) || value.length !== 4) return value
    const [top, right, bottom, left] = value
    if (top === right && top === bottom && top === left) return top
    if (top === bottom && right === left) return [top, right]
    return [top, right, bottom, left]
  }

  function writeStroke(node: SceneNode, result: PenNode, path: string) {
    if (node.strokes.length) {
      const first = node.strokes[0]
      const cap = first.cap ?? node.strokeCap
      const join = first.join ?? node.strokeJoin
      const dashPattern = first.dashPattern ?? []
      if (!(cap in CAPS)) add(node, `${path}/strokeCap`, `Stroke cap ${cap} is not supported.`)
      for (const [index, stroke] of node.strokes.entries()) {
        if (
          stroke.weight !== first.weight ||
          stroke.align !== first.align ||
          (stroke.cap ?? node.strokeCap) !== cap ||
          (stroke.join ?? node.strokeJoin) !== join ||
          !isEqual(stroke.dashPattern ?? [], dashPattern)
        )
          add(node, `${path}/strokes/${index}`, 'All stroke paints must share the same geometry.')
      }
      if (dashPattern.some((length) => length < 0))
        add(node, `${path}/strokeDash`, 'Stroke dash and gap lengths must be nonnegative.')
      if (dashPattern.length) result.strokeDash = [...dashPattern]
      result.stroke = paints(node, node.strokes, `${path}/strokes`)
      result.strokeWidth = node.independentStrokeWeights
        ? {
            top: node.borderTopWeight,
            right: node.borderRightWeight,
            bottom: node.borderBottomWeight,
            left: node.borderLeftWeight
          }
        : first.weight
      result.strokeAlignment = STROKE_ALIGNMENT[first.align]
      result.strokeLinecap = cap in CAPS ? CAPS[cap as keyof typeof CAPS] : 'butt'
      result.strokeLinejoin = join.toLowerCase()
    }
  }

  function writeVector(node: SceneNode, result: PenNode, path: string) {
    if (node.type === 'VECTOR') {
      if (!node.vectorNetwork) add(node, `${path}/vectorNetwork`, 'Vector geometry is missing.')
      else {
        const paths = vectorNetworkPaths(node.vectorNetwork)
        const rules = new Set(
          paths.filter((p) => p.windingRule !== 'NONE').map((p) => p.windingRule)
        )
        if (rules.size > 1)
          add(
            node,
            `${path}/vectorNetwork`,
            'Mixed winding rules cannot be represented by one .pen path.'
          )
        result.geometry = paths.map((p) => p.data).join(' ')
        result.fillRule = rules.has('EVENODD') ? 'evenodd' : 'nonzero'
        result.viewBox = [0, 0, node.width, node.height]
      }
    }
  }

  function inspectNode(
    node: SceneNode,
    path: string,
    copy: boolean,
    handled: ReadonlySet<keyof SceneNode>
  ) {
    const icon = iconForExport(graph, node)
    if (readIcon(node) && !icon)
      add(
        node,
        `${path}/icon`,
        'The icon has no verified supported source drawing or contains edits that a named .pen icon cannot preserve. Keep the .fig original or reset a copy to its source glyph.'
      )
    const diagnosticNode = icon
      ? { ...node, pluginData: withoutPluginData(node.pluginData, [OPEN_PENCIL_PLUGIN_DATA.icon]) }
      : node
    diagnostics.push(...nodeDiagnostics(diagnosticNode, path, copy, handled))
    return icon
  }

  function properties(
    node: SceneNode,
    path: string,
    topLevel = false,
    copy = false,
    ownedSlotContent = false
  ): PenNode {
    const handled = new Set(slots.handled(node))
    // Owned slot content may be cloned through a containing component. A plain layer's
    // componentId is copy provenance, not an instance link; the serialized layer is now owned.
    if (ownedSlotContent && node.type !== 'INSTANCE') handled.add('componentId')
    const icon = inspectNode(node, path, copy, handled)
    const script = scriptOfNode(node)
    const type = penNodeType(node)
    if (!type)
      add(
        node,
        `${path}/type`,
        `${node.type} nodes are not supported. Detach or convert a copy before exporting.`
      )
    const [x, y] = Matrix.mapPoints(getNodeLocalMatrix(node), [0, 0])
    const result: PenNode = {
      id: node.id,
      name: node.name,
      context: readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.nodeContext),
      type: type ?? 'frame',
      metadata: writePenMetadata(node),
      x,
      y,
      width: size(node, 'HORIZONTAL'),
      height: size(node, 'VERTICAL'),
      rotation: node.rotation * (node.flipX !== node.flipY ? 1 : -1),
      flipX: node.flipX,
      flipY: node.flipY,
      enabled: node.visible,
      opacity: node.opacity,
      fill: paints(node, node.fills, `${path}/fills`),
      stroke: [],
      effect: writeEffects(node, `${path}/effects`, add),
      cornerRadius: node.independentCorners
        ? [node.topLeftRadius, node.topRightRadius, node.bottomRightRadius, node.bottomLeftRadius]
        : node.cornerRadius,
      layout: node.layoutMode.toLowerCase(),
      layoutPosition: node.layoutPositioning.toLowerCase(),
      gap: node.itemSpacing,
      padding: [node.paddingTop, node.paddingRight, node.paddingBottom, node.paddingLeft],
      justifyContent: ALIGN[layoutJustification(node)],
      alignItems: node.counterAxisAlign === 'BASELINE' ? 'start' : ALIGN[node.counterAxisAlign],
      layoutIncludeStroke: node.strokesIncludedInLayout,
      clip: node.clipsContent
    }
    if (script) {
      result.scriptUri = script.uri
      result.inputs = script.inputs
      delete result.fill
      delete result.stroke
      delete result.cornerRadius
      delete result.layout
      delete result.gap
      delete result.padding
      delete result.justifyContent
      delete result.alignItems
      delete result.layoutIncludeStroke
    }
    if (icon) {
      const { color, ...fields } = icon
      Object.assign(result, fields, { type: 'icon' })
      if (color) result.fill = colorToHex8(color)
    }
    if (node.type === 'COMPONENT') result.reusable = true
    if (!copy && slots.suggestions(node)) result.slot = slots.suggestions(node)
    writeStroke(node, result, path)
    if (node.type === 'POLYGON') result.polygonCount = node.pointCount
    if (node.type === 'ELLIPSE' && node.arcData) {
      result.startAngle = (-node.arcData.startingAngle * 180) / Math.PI
      result.sweepAngle = (-(node.arcData.endingAngle - node.arcData.startingAngle) * 180) / Math.PI
      result.innerRadius = node.arcData.innerRadius
    }
    writeText(node, result)
    writeVector(node, result, path)
    variableContext.apply(node, result, path, topLevel)
    result.padding = compactPadding(result.padding)
    return finishNote(graph, node, result, diagnostics, target)
  }

  function writeMissingReference(node: SceneNode, path: string): PenNode | undefined {
    const missingField = OPEN_PENCIL_PLUGIN_DATA.penMissingLibraryReference
    if (hasPluginData(node.pluginData, missingField)) {
      const missing = readPluginData(node.pluginData, missingField)
      const raw = v.safeParse(penNodeSchema, missing?.reference)
      if (
        missing &&
        raw.success &&
        imports?.[missing.alias] === missing.source &&
        node.childIds.length === 0 &&
        (missing.dependency === 'layer-values'
          ? missingImports?.[missing.alias] === missing.source
          : raw.output.type === 'ref' && raw.output.ref?.startsWith(`${missing.alias}:`))
      )
        return { ...raw.output, id: node.id }
      add(node, `${path}/ref`, 'The missing library reference must be reconnected before saving.')
    }
    return undefined
  }

  function write(
    node: SceneNode,
    path: string,
    topLevel = false,
    ownedSlotContent = false
  ): PenNode {
    if (node.id.includes('/'))
      add(node, `${path}/id`, 'IDs containing / cannot be written as .pen node IDs.')
    if (paged && node.type === 'LINE')
      add(node, `${path}/type`, 'Legacy line layers cannot be saved in a paged Pen document.')
    if (isGeneratedIconDefinition(node))
      add(
        node,
        `${path}/icon`,
        'An edited icon source cannot be regenerated from a named Pen glyph.'
      )
    if (hasCanvasBrowser(node)) return writeBrowser(node, path, topLevel, diagnostics)
    const missingReference = writeMissingReference(node, path)
    if (missingReference) return missingReference
    if (ownedSlotContent && node.type === 'COMPONENT')
      add(
        node,
        `${path}/reusable`,
        'Component definitions inside owned slot content are not supported. Insert an instance instead.'
      )
    if (node.type === 'INSTANCE' && !isPenIconInstance(graph, node))
      return writeInstance(graph, node, path, topLevel, properties, diagnostics, (child, at) =>
        write(child, at, false, true)
      )
    const result = properties(node, path, topLevel, node.type === 'INSTANCE', ownedSlotContent)
    if (node.childIds.length && !scriptOfNode(node) && result.type !== 'icon' && !noteOfNode(node))
      result.children = graph
        .getChildren(node.id)
        .map((child, index) => write(child, `${path}/children/${index}`, false, ownedSlotContent))
    return result
  }

  const writePageChildren = (page: SceneNode, path: string) =>
    graph
      .getChildren(page.id)
      .filter((node) => !iconDefinitions.has(node.id))
      .map((node, index) => write(node, `${path}/children/${index}`, true))
  let children: PenNode[] = []
  if (paged) {
    children = pages.map((page, index) => {
      const path = `/children/${index}`
      if (!page.id || page.id.includes('/'))
        add(page, `${path}/id`, 'Pen page IDs must be nonempty and cannot contain /.')
      return {
        type: 'page',
        id: page.id,
        name: page.name,
        children: writePageChildren(page, path)
      }
    })
  } else if (pages[0]) {
    children = writePageChildren(pages[0], '')
  }
  const variables = variableContext.variables
  const variableField = OPEN_PENCIL_PLUGIN_DATA.penMissingLibraryVariables
  if (hasPluginData(rootData, variableField)) {
    const retained = v.safeParse(penVariablesSchema, readPluginData(rootData, variableField))
    if (!retained.success || !missingImports) {
      diagnostics.push({
        path: '/variables',
        message: 'Reconnect missing library variables before saving.'
      })
    } else {
      for (const [name, definition] of Object.entries(retained.output)) {
        if (Object.hasOwn(variables, name)) {
          diagnostics.push({
            path: '/variables',
            message: `A new variable conflicts with the unavailable variable “${name}”.`
          })
          continue
        }
        if (!canWriteHeldConditions(definition, variableContext.themes, imports)) {
          diagnostics.push({
            path: '/variables',
            message: `The unavailable variable “${name}” uses a theme mode that is missing from this document.`
          })
          continue
        }
        Object.defineProperty(variables, name, { value: definition, enumerable: true })
      }
    }
  }
  let version: PenDocument['version'] = '2.21'
  if (paged) version = PEN_PAGED_VERSION
  else if (children.some(includesNote)) version = '2.22'

  const document: PenDocument = {
    version,
    fileToken: readPluginData(rootData, OPEN_PENCIL_PLUGIN_DATA.penFileToken),
    fonts: readPluginData(rootData, OPEN_PENCIL_PLUGIN_DATA.documentFontDeclarations),
    imports,
    themes: variableContext.themes,
    variables,
    children
  }
  inspectNumbers(document, '', diagnostics)
  if (diagnostics.length) throw new PenExportError(diagnostics)
  return document
}

function inspectNumbers(value: unknown, path: string, diagnostics: PenExportDiagnostic[]): void {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    diagnostics.push({ path, message: 'Non-finite numbers cannot be represented in .pen JSON.' })
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value))
      inspectNumbers(child, `${path}/${key}`, diagnostics)
  }
}

export function writePenFile(graph: SceneGraph): string {
  return `${JSON.stringify(writePenDocument(graph), null, 2)}\n`
}

export { PenExportError, type PenExportDiagnostic }
