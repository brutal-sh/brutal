import type { Canvas } from 'canvaskit-wasm'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import Matrix from '@open-pencil/scene-graph/matrix'

import { ResourceCache } from '#core/cache/resource'
import type { RenderOverlays } from '#core/canvas/renderer'
import { createSceneGeometry } from '#core/geometry'

import type { SceneCanvas } from './types'

export interface BackdropReplay {
  childLimits: ReadonlyMap<string, number>
  pixels: ResourceCache<string, Uint8Array>
}

/** Close the current node's parent before that node, and each higher parent after its branch. */
function painterPrefix(graph: SceneGraph, node: SceneNode) {
  const childLimits = new Map<string, number>()
  let child = node
  while (child.parentId) {
    const parent = graph.getNode(child.parentId)
    if (!parent || childLimits.has(parent.id)) return null
    const index = parent.childIds.indexOf(child.id)
    if (index === -1) return null
    childLimits.set(parent.id, index + (child === node ? 0 : 1))
    if (parent.type === 'CANVAS') return { page: parent, childLimits }
    child = parent
  }
  return null
}

/** Paint in world order into a real surface transformed into the target layer's own axes. */
export function drawPainterPrefix(
  context: SceneCanvas,
  canvas: Canvas,
  node: SceneNode,
  overlays: RenderOverlays,
  pixels: BackdropReplay['pixels']
) {
  const { r } = context
  const graph = r.backdropSource ?? context.graph
  const original = graph === context.graph ? node : graph.getNode(node.id)
  if (!original) return
  const prefix = painterPrefix(graph, original)
  const fromWorld = Matrix.invert(
    createSceneGeometry(graph, overlays.rotationPreview).worldMatrix(original)
  )
  if (!prefix || !fromWorld) return
  const { page, childLimits } = prefix
  canvas.concat(fromWorld)
  const drawing = { ...overlays, backdropReplay: { childLimits, pixels } }
  for (const id of page.childIds.slice(0, childLimits.get(page.id))) {
    r.renderNode(canvas, graph, id, drawing)
  }
}

/** One bounded buffer shared by the root draw and its nested backdrop replays. */
export interface BackdropPixelScope {
  cache?: BackdropReplay['pixels']
}

function createBackdropPixelCache() {
  return new ResourceCache<string, Uint8Array>({
    maxWeight: 32 * 1024 * 1024,
    weight: (bytes) => bytes.byteLength
  })
}

export function backdropPixelCache(overlays: RenderOverlays) {
  if (overlays.backdropReplay) return overlays.backdropReplay.pixels
  const scope = overlays.backdropPixels
  return scope ? (scope.cache ??= createBackdropPixelCache()) : createBackdropPixelCache()
}
