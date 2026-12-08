import type { Canvas } from 'canvaskit-wasm'

import { type SceneNode, type SceneGraph } from '@open-pencil/scene-graph'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { drawLayoutGrids } from '#core/canvas/layout-grids'
import type { SkiaRenderer, RenderOverlays } from '#core/canvas/renderer'
import { renderNodeContent, renderChildren, type ChildPlacement } from '#core/canvas/scene/content'
import { applyNodeTransforms, isCulled, hasNodeTransform } from '#core/canvas/scene/geometry'
import { beginNodeLayers, finishNodeLayers } from '#core/canvas/scene/layers'
import { isActiveShaderEffect, renderPostEffects } from '#core/canvas/scene/post-effects'
import type { SceneCanvas } from '#core/canvas/scene/types'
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

  const context = { r, canvas, graph }
  const placement = {
    position,
    transformed:
      hasTransformedAncestor || hasNodeTransform(projectedNode(node, overlays.rotationPreview))
  }

  canvas.save()
  try {
    canvas.translate(node.x, node.y)
    // The target's own ancestors have only painted a prefix. Applying their complete effect
    // would include unborn pixels, and an ancestor shader could depend on this very target.
    const partialAncestor = overlays.backdropReplay?.childLimits.has(node.id)
    const postEffect = partialAncestor ? null : tryPostEffects(context, node, overlays, placement)
    const layers = beginNodeLayers(context, node, overlays, postEffect !== null)
    try {
      applyNodeTransforms(canvas, node, overlays)
      if (postEffect) {
        const { image, rect } = postEffect
        canvas.drawImageRectOptions(
          image,
          r.ck.LTRBRect(0, 0, image.width(), image.height()),
          rect,
          r.ck.FilterMode.Linear,
          r.ck.MipmapMode.None,
          null
        )
        drawLayoutGrids(r, canvas, node)
      } else {
        drawNodeArtwork(context, node, overlays, placement)
      }
    } finally {
      postEffect?.image.delete()
      finishNodeLayers(context, layers)
    }
  } finally {
    canvas.restore()
  }
}

function drawNodeArtwork(
  context: SceneCanvas,
  node: SceneNode,
  overlays: RenderOverlays,
  placement: ChildPlacement
): void {
  const { r, canvas, graph } = context
  renderLayerShadows(r, canvas, graph, node, 'behind')
  renderNodeContent(context, node, overlays)
  drawLayoutGrids(r, canvas, node)
  renderChildren(context, node, overlays, placement)
  if (!overlays.backdropReplay?.childLimits.has(node.id))
    renderLayerShadows(r, canvas, graph, node, 'front')
}

function tryPostEffects(
  context: SceneCanvas,
  node: SceneNode,
  overlays: RenderOverlays,
  placement: ChildPlacement
) {
  if (!node.effects.some(isActiveShaderEffect)) return null
  try {
    return renderPostEffects(context, node, overlays, (canvas) =>
      drawNodeArtwork({ ...context, canvas }, node, overlays, placement)
    )
  } catch (error) {
    // A preview may still show the editable artwork when a shader fails; an isolated render must
    // report the failure instead of handing the user a successful export with the effect missing.
    if (context.r.renderingIsolatedScene) throw error
    return null
  }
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
