import type { Canvas, CanvasKit, Paint, Path } from 'canvaskit-wasm'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import type { Size } from '@open-pencil/scene-graph/primitives'

import { baseShapePath, makeBooleanOperationPath } from './boolean'
import { SkiaRenderer } from './renderer'
import { drawOutline, withNodeOutline } from './shapes'

function drawPathMask(canvas: Canvas, paint: Paint, path: Path, node: SceneNode, size: Size) {
  let { width, height } = node
  let x = 0
  let y = 0
  if (node.type === 'LINE' && (width === 0 || height === 0)) {
    // A horizontal or vertical line has area in its stroke, outside its zero-size axis.
    const [left, top, right, bottom] = path.computeTightBounds()
    if (width === 0) {
      x = left
      width = right - left
    }
    if (height === 0) {
      y = top
      height = bottom - top
    }
  }
  if (width <= 0 || height <= 0) return
  canvas.scale(size.width / width, size.height / height)
  canvas.translate(-x, -y)
  canvas.drawPath(path, paint)
}

function drawShapeMask(
  renderer: SkiaRenderer,
  canvas: Canvas,
  paint: Paint,
  graph: SceneGraph,
  node: SceneNode,
  size: Size
) {
  if (node.type === 'BOOLEAN_OPERATION' || node.type === 'TEXT' || node.type === 'LINE') {
    const path =
      node.type === 'BOOLEAN_OPERATION'
        ? makeBooleanOperationPath(renderer, node, graph)
        : baseShapePath(renderer, node)
    if (path) {
      try {
        drawPathMask(canvas, paint, path, node, size)
      } finally {
        path.delete()
      }
    } else if (node.type === 'TEXT' && node.text.trim()) {
      throw new Error('The shape-distance shader requires outlines for the text layer.')
    }
    return
  }

  if (node.width <= 0 || node.height <= 0) return
  canvas.scale(size.width / node.width, size.height / node.height)
  withNodeOutline(renderer, node, (outline) => drawOutline(canvas, outline, paint))
}

/** Rasterize the node-local shape as packed, top-to-bottom alpha, independent of paint and effects. */
export function rasterizeShaderShape(
  ck: CanvasKit,
  graph: SceneGraph,
  node: SceneNode,
  size: Size,
  existingRenderer?: SkiaRenderer
): Uint8Array {
  const { width, height } = size
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)
    throw new RangeError('Shader shape mask dimensions must be positive integers.')

  const surface = ck.MakeSurface(width, height)
  if (!surface) throw new Error('Could not allocate the shader shape mask.')
  let ownedRenderer: SkiaRenderer | undefined
  try {
    const renderer =
      existingRenderer?.ck === ck && !existingRenderer.isDestroyed()
        ? existingRenderer
        : (ownedRenderer = new SkiaRenderer(ck, surface))
    const paint = new ck.Paint()
    try {
      paint.setColor(ck.WHITE)
      paint.setAntiAlias(true)
      const canvas = surface.getCanvas()
      canvas.clear(ck.TRANSPARENT)
      drawShapeMask(renderer, canvas, paint, graph, node, size)
      const pixels = canvas.readPixels(0, 0, {
        width,
        height,
        colorType: ck.ColorType.RGBA_8888,
        alphaType: ck.AlphaType.Premul,
        colorSpace: ck.ColorSpace.SRGB
      })
      if (!(pixels instanceof Uint8Array) || pixels.length !== width * height * 4)
        throw new Error('Could not read the shader shape mask.')
      const alpha = new Uint8Array(width * height)
      for (let index = 0; index < alpha.length; index++) alpha[index] = pixels[index * 4 + 3]
      return alpha
    } finally {
      paint.delete()
    }
  } finally {
    if (ownedRenderer) ownedRenderer.destroy()
    else surface.dispose()
  }
}
