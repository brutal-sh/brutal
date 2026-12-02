import type { Fill, SceneNode } from '@open-pencil/scene-graph'
import { getNodeLocalMatrix } from '@open-pencil/scene-graph/coordinate'
import Matrix from '@open-pencil/scene-graph/matrix'
import type { Rect, Size, Vector } from '@open-pencil/scene-graph/primitives'

export const CROP_CORNERS = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 }
] as const

export type CropGesture = 'frame' | 'image' | { corner: Vector }

type ImageTransform = NonNullable<Fill['imageTransform']>

/** Reframes the crop while leaving the underlying image fixed in parent coordinates. */
export function reframeCrop(node: SceneNode, transform: ImageTransform, rect: Rect) {
  const offset = { x: rect.x / node.width, y: rect.y / node.height }
  const scale = { x: rect.width / node.width, y: rect.height / node.height }
  const origin = Matrix.mapPoint(getNodeLocalMatrix(node), rect)
  const pivot = Matrix.mapPoint(
    getNodeLocalMatrix({ ...node, width: rect.width, height: rect.height }, { x: 0, y: 0 }),
    { x: 0, y: 0 }
  )
  return {
    bounds: {
      x: origin.x - pivot.x,
      y: origin.y - pivot.y,
      width: rect.width,
      height: rect.height
    },
    transform: {
      m00: transform.m00 * scale.x,
      m01: transform.m01 * scale.y,
      m02: transform.m02 + transform.m00 * offset.x + transform.m01 * offset.y,
      m10: transform.m10 * scale.x,
      m11: transform.m11 * scale.y,
      m12: transform.m12 + transform.m10 * offset.x + transform.m11 * offset.y
    }
  }
}

export function translatedImage(transform: ImageTransform, size: Size, delta: Vector) {
  const x = delta.x / size.width
  const y = delta.y / size.height
  return {
    ...transform,
    m02: transform.m02 - transform.m00 * x - transform.m01 * y,
    m12: transform.m12 - transform.m10 * x - transform.m11 * y
  }
}

export function resizeCrop(size: Size, corner: Vector, delta: Vector): Rect {
  const x = corner.x === 0 ? Math.min(delta.x, size.width - 1) : 0
  const y = corner.y === 0 ? Math.min(delta.y, size.height - 1) : 0
  return {
    x,
    y,
    width: corner.x === 1 ? Math.max(1, size.width + delta.x) : size.width - x,
    height: corner.y === 1 ? Math.max(1, size.height + delta.y) : size.height - y
  }
}

/** Maps the source image's unit square into the cropped layer's local pixels. */
export function cropImageMatrix(transform: ImageTransform, size: Size) {
  const { m00, m01, m02, m10, m11, m12 } = transform
  const inverse = Matrix.invert([m00, m01, m02, m10, m11, m12, 0, 0, 1])
  return inverse && Matrix.multiply(Matrix.scaled(size.width, size.height), inverse)
}
