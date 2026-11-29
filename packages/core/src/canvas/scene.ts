import type { Canvas } from 'canvaskit-wasm'

import { type SceneNode, type SceneGraph } from '@open-pencil/scene-graph'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { drawLayoutGrids } from '#core/canvas/layout-grids'
import type { SkiaRenderer, RenderOverlays } from '#core/canvas/renderer'
import { renderNodeContent, renderChildren } from '#core/canvas/scene/content'
import { applyNodeTransforms, isCulled, hasNodeTransform } from '#core/canvas/scene/geometry'
import { beginNodeLayers, finishNodeLayers } from '#core/canvas/scene/layers'
import { renderLayerShadows } from '#core/canvas/shadows'
import { stickyPlaceholderNode } from '#core/canvas/text/placeholder'
import { projectedNode } from '#core/geometry'
import { fontManager } from '#core/text/fonts'
export function renderNodeSelf(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  ...[nodeId, overlays = {}]: [nodeId: string, overlays?: RenderOverlays]
): void {
  const node = graph.getNode(nodeId)
  if (
    !node ||
    node.internalOnly ||
    !node.visible ||
    node.isMask ||
    fontManager.isNodeBlocked(nodeId)
  ) {
    return
  }
  canvas.save()
  canvas.translate(node.x, node.y)
  applyNodeTransforms(canvas, node, overlays)
  renderNodeContent({ r, canvas, graph }, node, overlays)
  drawLayoutGrids(r, canvas, node)
  canvas.restore()
}

/**
 * Whether the canvas draws a node itself: not hidden, a mask, blocked on fonts, drawn live by
 * node-edit mode, or left to a live island while the canvas previews.
 */
function drawsNode(node: SceneNode, overlays: RenderOverlays): boolean {
  if (node.internalOnly || !node.visible || node.isMask || fontManager.isNodeBlocked(node.id))
    return false
  return overlays.nodeEditState?.nodeId !== node.id && !overlays.playIslands?.has(node.id)
}

type RenderNodeArguments = [
  nodeId: string,
  overlays: RenderOverlays,
  parentAbsX?: number,
  parentAbsY?: number,
  hasTransformedAncestor?: boolean
]

export function renderNode(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  ...[
    nodeId,
    overlays,
    parentAbsX = 0,
    parentAbsY = 0,
    hasTransformedAncestor = false
  ]: RenderNodeArguments
): void {
  const found = graph.getNode(nodeId)
  if (!found || !drawsNode(found, overlays)) return
  const node = stickyPlaceholderNode(graph, found, r.stickyPlaceholder) ?? found

  r._nodeCount++

  const position = { x: parentAbsX + node.x, y: parentAbsY + node.y }

  if (
    isCulled(r, graph, node, {
      ...position,
      hasTransformedAncestor,
      preview: overlays.rotationPreview
    })
  ) {
    r._culledCount++
    return
  }

  canvas.save()
  canvas.translate(node.x, node.y)

  const context = { r, canvas, graph }
  const layers = beginNodeLayers(context, node, overlays)

  applyNodeTransforms(canvas, node, overlays)
  renderLayerShadows(r, canvas, graph, node, 'behind')
  renderNodeContent(context, node, overlays)
  drawLayoutGrids(r, canvas, node)
  renderChildren(context, node, overlays, {
    position,
    transformed:
      hasTransformedAncestor || hasNodeTransform(projectedNode(node, overlays.rotationPreview))
  })
  renderLayerShadows(r, canvas, graph, node, 'front')

  finishNodeLayers(context, layers)
  canvas.restore()
}
const RESUMABLE_SUBTREE_NODES = 64

export function canResumeRecording(
  graph: SceneGraph,
  node: SceneNode,
  counts: ReadonlyMap<string, number>
): boolean {
  if ((counts.get(node.id) ?? 0) < RESUMABLE_SUBTREE_NODES) return false
  if (node.type !== 'FRAME' && node.type !== 'GROUP' && node.type !== 'SECTION') return false
  if (
    node.opacity !== 1 ||
    hasNodeTransform(node) ||
    node.effects.some((effect) => effect.visible)
  ) {
    return false
  }
  return (
    (node.blendMode === 'NORMAL' || node.blendMode === 'PASS_THROUGH') &&
    !node.childIds.some((childId) => graph.getNode(childId)?.isMask)
  )
}

/** The recording canvas keeps ancestor clips open between batches. Draw-layer boundaries stay atomic. */
export function* renderNodeInParts(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  nodeId: string,
  counts: ReadonlyMap<string, number>,
  origin: Vector = { x: 0, y: 0 }
): Generator<void> {
  const node = graph.getNode(nodeId)
  if (!node || !drawsNode(node, {})) return
  if (!canResumeRecording(graph, node, counts)) {
    r.renderNode(canvas, graph, nodeId, {}, origin.x, origin.y)
    yield
    return
  }

  const position = { x: origin.x + node.x, y: origin.y + node.y }
  r._nodeCount++
  if (isCulled(r, graph, node, { ...position, hasTransformedAncestor: false })) {
    r._culledCount++
    return
  }
  renderNodeSelf(r, canvas, graph, nodeId)
  yield
  canvas.save()
  try {
    canvas.translate(node.x, node.y)
    if (node.type === 'FRAME' && node.clipsContent) r.clipNodeShape(canvas, node)
    for (const childId of node.childIds) {
      yield* renderNodeInParts(r, canvas, graph, childId, counts, position)
    }
  } finally {
    canvas.restore()
  }
}

export { renderSection, renderComponentSet } from '#core/canvas/scene/containers'

export { renderShape, renderShapeUncached, paintShapeContent } from '#core/canvas/scene/shapes'

export { renderText } from '#core/canvas/text/renderer'
