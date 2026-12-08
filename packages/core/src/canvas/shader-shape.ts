import type { CanvasKit } from 'canvaskit-wasm'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import type { Size } from '@open-pencil/scene-graph/primitives'

import { SkiaRenderer } from './renderer'
import { rasterizeShaderShapeMask } from './shader-shape-mask'

/** Rasterize the node-local shape as packed, top-to-bottom alpha, independent of paint and effects. */
export function rasterizeShaderShape(
  ck: CanvasKit,
  graph: SceneGraph,
  node: SceneNode,
  size: Size,
  existingRenderer?: SkiaRenderer
): Uint8Array {
  if (existingRenderer?.ck === ck && !existingRenderer.isDestroyed())
    return rasterizeShaderShapeMask(existingRenderer, graph, node, size)
  const surface = ck.MakeSurface(1, 1)
  if (!surface) throw new Error('Could not allocate the shader shape renderer.')
  const renderer = new SkiaRenderer(ck, surface)
  try {
    return rasterizeShaderShapeMask(renderer, graph, node, size)
  } finally {
    renderer.destroy()
  }
}
