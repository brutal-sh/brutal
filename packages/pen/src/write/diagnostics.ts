import { isEqual } from 'es-toolkit'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { noteOfNode } from '@open-pencil/scene-graph/generated'
import { isReusableInstance, ownsInstanceChildren } from '@open-pencil/scene-graph/instances'
import { createDefaultNode } from '@open-pencil/scene-graph/node-defaults'
import {
  contentPluginData,
  hasPluginData,
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withoutPluginData
} from '@open-pencil/scene-graph/plugin-data'
import { scriptOfNode } from '@open-pencil/scene-graph/scripts'
import { fragmentShaderOf, readShaderPaints } from '@open-pencil/scene-graph/shaders'

import { canWriteBrowserTextNoWrap, withoutWrittenBrowserMetadata } from '../metadata'

export interface PenExportDiagnostic {
  nodeId?: string
  path: string
  message: string
  supportedTarget?: 'brut'
}

export class PenExportError extends Error {
  readonly code = 'pen-export-loss'
  constructor(readonly diagnostics: readonly PenExportDiagnostic[]) {
    const saveAsBrut =
      diagnostics.length > 0 &&
      diagnostics.every(({ supportedTarget }) => supportedTarget === 'brut')
    const guidance = saveAsBrut
      ? 'Keep the original file. Use Save As to save a new .brut copy with these features intact.'
      : 'Keep the original file and simplify a copy before exporting.'
    const details = diagnostics.slice(0, 8).map(({ path, message }) => `${path}: ${message}`)
    if (diagnostics.length > 8) details.push(`…and ${diagnostics.length - 8} more.`)
    super(
      [
        'Cannot export this content to .pen without losing unsupported features.',
        guidance,
        ...details
      ].join('\n')
    )
    this.name = 'PenExportError'
  }
}

/** Fields represented by the writer; every other non-default content field is rejected. */
const WRITTEN = new Set<keyof SceneNode>([
  'id',
  'type',
  'name',
  'parentId',
  'childIds',
  'x',
  'y',
  'width',
  'height',
  'rotation',
  'flipX',
  'flipY',
  'visible',
  'opacity',
  'fills',
  'strokes',
  'effects',
  'cornerRadius',
  'independentCorners',
  'topLeftRadius',
  'topRightRadius',
  'bottomRightRadius',
  'bottomLeftRadius',
  'clipsContent',
  'layoutMode',
  'primaryAxisAlign',
  'counterAxisAlign',
  'primaryAxisSizing',
  'counterAxisSizing',
  'itemSpacing',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'layoutPositioning',
  'layoutGrow',
  'layoutAlignSelf',
  'strokesIncludedInLayout',
  'strokeCap',
  'strokeJoin',
  'strokeWeight',
  'strokeAlign',
  'independentStrokeWeights',
  'borderTopWeight',
  'borderRightWeight',
  'borderBottomWeight',
  'borderLeftWeight',
  'text',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'italic',
  'textAlignHorizontal',
  'textAlignVertical',
  'textAutoResize',
  'letterSpacing',
  'lineHeight',
  'pointCount',
  'vectorNetwork',
  'arcData',
  'pluginData',
  'blendMode',
  'boundVariables',
  'variableModes'
])

/** Cache, provenance and editor preferences have no .pen equivalent; never authored content. */
const EDITOR_ONLY = new Set<keyof SceneNode>([
  'source',
  'derivedLayout',
  'expanded',
  'autoRename',
  'exportSettings',
  'textPicture',
  'derivedTextGlyphs',
  'derivedTextHeight',
  // The .pen text model uses the font's default optical size.
  'opticalSizeFromFontSize'
])

export function nodeDiagnostics(
  node: SceneNode,
  path: string,
  copy = false,
  handled?: ReadonlySet<keyof SceneNode>,
  written: ReadonlySet<keyof SceneNode> = WRITTEN
): PenExportDiagnostic[] {
  const diagnostics: PenExportDiagnostic[] = []
  const add = (field: string, message: string) =>
    diagnostics.push({ nodeId: node.id, path: `${path}/${field}`, message })
  const defaults = createDefaultNode(() => node.id, node.type)
  for (const field of Object.keys(defaults) as (keyof SceneNode)[]) {
    if (copy && (field === 'componentId' || field === 'instanceOverrides')) continue
    if (field === 'componentId' && node.componentId === '') continue
    if (hasExplicitDefault(node, field)) continue
    if (field === 'maxLines' && canWriteBrowserTextNoWrap(node)) continue
    if (
      !handled?.has(field) &&
      !written.has(field) &&
      !EDITOR_ONLY.has(field) &&
      !isEqual(node[field], defaults[field])
    ) {
      add(field, `The non-default ${field} property is not supported by .pen export.`)
    }
  }
  inspectPluginContent(node, add)
  inspectNodeFeatures(node, add)
  if (!copy && node.id.includes('/'))
    add('id', 'IDs containing / cannot be written as .pen node IDs.')
  return diagnostics
}

function hasExplicitDefault(node: SceneNode, field: keyof SceneNode): boolean {
  // Native archives can write explicit identity factors for bound numeric properties.
  if (field === 'variableBindingScales') {
    return Object.values(node.variableBindingScales).every((scale) => scale === 1)
  }

  // FIG recovery writes these default shaping features explicitly.
  if (field === 'fontFeatures' && node.type === 'TEXT') {
    return node.fontFeatures.every(({ tag, enabled }) => {
      const feature = tag.toUpperCase()
      return enabled && (feature === 'LIGA' || feature === 'CALT')
    })
  }

  return false
}

type NodeProblem = (field: string, message: string) => unknown

function inspectPluginMetadataValidity(node: SceneNode, add: NodeProblem) {
  if (
    hasPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.mainAxisDistribution) &&
    readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.mainAxisDistribution) === undefined
  )
    add('layout', 'Invalid distribution metadata cannot be exported.')
  if (
    hasPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.nodeContext) &&
    readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.nodeContext) === undefined
  )
    add('context', 'Invalid node context metadata cannot be exported.')
  if (
    hasPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.deferredFill) &&
    readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.deferredFill) === undefined
  )
    add('sizing', 'Invalid deferred fill metadata cannot be exported.')
  if (
    hasPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.hugFallback) &&
    readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.hugFallback) === undefined
  )
    add('sizing', 'Invalid Hug fallback metadata cannot be exported.')
  if (hasPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.script) && !scriptOfNode(node))
    add('script', 'Invalid Script metadata cannot be exported.')
  if (hasPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.note) && !noteOfNode(node))
    add('note', 'Invalid Note metadata cannot be exported.')
}

function inspectPluginContent(node: SceneNode, add: NodeProblem) {
  inspectPluginMetadataValidity(node, add)
  const shaders = readShaderPaints(node)
  if (
    contentPluginData(
      withoutPluginData(withoutWrittenBrowserMetadata(node), [
        ...(shaders.length > 0 && shaders.every((shader) => fragmentShaderOf(shader.preset))
          ? [OPEN_PENCIL_PLUGIN_DATA.shader]
          : []),
        OPEN_PENCIL_PLUGIN_DATA.nodeContext,
        ...(isReusableInstance(node) ? [OPEN_PENCIL_PLUGIN_DATA.reusableInstance] : []),
        ...(ownsInstanceChildren(node) ? [OPEN_PENCIL_PLUGIN_DATA.authoredInstanceChildren] : []),
        ...(node.type === 'FRAME' &&
        readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.slideOrder) !== undefined
          ? [OPEN_PENCIL_PLUGIN_DATA.slideOrder]
          : []),
        ...(scriptOfNode(node) ? [OPEN_PENCIL_PLUGIN_DATA.script] : []),
        ...(noteOfNode(node) ? [OPEN_PENCIL_PLUGIN_DATA.note] : []),
        OPEN_PENCIL_PLUGIN_DATA.meshPaints,
        OPEN_PENCIL_PLUGIN_DATA.deferredFill,
        OPEN_PENCIL_PLUGIN_DATA.hugFallback,
        OPEN_PENCIL_PLUGIN_DATA.mainAxisDistribution,
        OPEN_PENCIL_PLUGIN_DATA.mainAxisGapMode
      ])
    ).length
  )
    add('pluginData', 'Plugin content (including shaders, icons and behaviours) is not supported.')
}

function inspectNodeFeatures(node: SceneNode, add: NodeProblem) {
  if (node.vectorNetwork && node.type !== 'VECTOR')
    add('vectorNetwork', 'Custom vector geometry on a non-vector node is not supported.')
  if (node.arcData && node.type !== 'ELLIPSE')
    add('arcData', 'Arc geometry is supported only on ellipses.')
  if (node.childIds.length && node.blendMode === 'NORMAL')
    add('blendMode', 'Isolated normal blending on containers is not supported.')
  if (!['PASS_THROUGH', 'NORMAL'].includes(node.blendMode))
    add('blendMode', `Layer blend mode ${node.blendMode} is not supported.`)
  if (node.type === 'TEXT' && node.textAutoResize === 'TRUNCATE')
    add('textAutoResize', 'Truncated text is not supported.')
  if (node.type === 'TEXT' && node.strokes.length)
    add('strokes', 'Text strokes are not supported by the .pen reader.')
  if (
    node.type === 'GROUP' &&
    (node.fills.length || node.strokes.length || node.layoutMode !== 'NONE' || node.clipsContent)
  )
    add('type', 'Groups with their own paint, clipping or layout are not supported.')
  inspectLayout(node, add)
}

function inspectLayout(node: SceneNode, add: NodeProblem) {
  if (!['NONE', 'HORIZONTAL', 'VERTICAL'].includes(node.layoutMode))
    add('layoutMode', 'Only horizontal and vertical stacks are supported.')
  if (!['MIN', 'CENTER', 'MAX', 'STRETCH'].includes(node.counterAxisAlign))
    add('counterAxisAlign', 'Baseline alignment is not supported.')
  if (!['AUTO', 'STRETCH'].includes(node.layoutAlignSelf))
    add('layoutAlignSelf', 'Only auto and stretch child alignment are supported.')
  if (node.layoutGrow !== 0 && node.layoutGrow !== 1)
    add('layoutGrow', 'Weighted fill sizing is not supported.')
}

export function documentDiagnostics(
  graph: SceneGraph,
  paged: boolean,
  generatedPages: ReadonlySet<string>
): PenExportDiagnostic[] {
  const diagnostics: PenExportDiagnostic[] = []
  const root = graph.getNode(graph.rootId)
  const imports = readPluginData(root?.pluginData, OPEN_PENCIL_PLUGIN_DATA.penLibraryImports)
  const pages = graph.getPages(true)
  const authoredPages = pages.filter((page) => {
    if (generatedPages.has(page.id)) return false
    if (!page.internalOnly) return true
    return graph.getChildren(page.id).some((node) => {
      const source = readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.penLibraryLayerId)
      return !source || !imports || !Object.hasOwn(imports, source.split(':', 1)[0])
    })
  })
  if (paged) {
    if (!authoredPages.length || authoredPages.some((page) => page.internalOnly))
      diagnostics.push({
        path: '/pages',
        message: 'A paged Pen document needs visible pages and cannot preserve hidden page content.'
      })
  } else if (authoredPages.length !== 1) {
    diagnostics.push({
      path: '/pages',
      message: '.pen stores one canvas. Export one page at a time.'
    })
  }
  for (const node of [root, ...pages]) {
    if (!node) continue
    const path = node.id === graph.rootId ? '/document' : `/pages/${node.id}`
    if (
      node.fills.length ||
      node.strokes.length ||
      node.effects.length ||
      node.layoutMode !== 'NONE'
    )
      diagnostics.push({
        nodeId: node.id,
        path,
        message:
          'Page/document paint, effects or layout cannot be stored on the .pen canvas. Move the content into a frame.'
      })
    if (
      contentPluginData(node.pluginData).length ||
      hasPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.comments)
    )
      diagnostics.push({
        nodeId: node.id,
        path: `${path}/pluginData`,
        message: 'Document/page plugin content and comments are not supported.'
      })
  }
  if (graph.documentColorSpace !== 'srgb')
    diagnostics.push({ path: '/documentColorSpace', message: 'Only sRGB documents are supported.' })
  return diagnostics
}
