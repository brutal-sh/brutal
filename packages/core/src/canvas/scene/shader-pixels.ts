import type { Canvas, Image, ImageInfo, Surface } from 'canvaskit-wasm'

import type { SceneNode } from '@open-pencil/scene-graph'
import type { Size, Vector } from '@open-pencil/scene-graph/primitives'
import type { FragmentShader } from '@open-pencil/scene-graph/shaders'

import type { RenderOverlays } from '#core/canvas/renderer'

import { backdropPixelCache, drawPainterPrefix, type BackdropReplay } from './backdrop'
import type { SceneCanvas } from './types'

export interface ShaderTexturePixels extends Size {
  data: Uint8Array
}

export interface ShaderPaintTexture extends Size {
  data: Uint8ClampedArray<ArrayBuffer>
}

export interface ShaderPixels extends ShaderTexturePixels {
  /** Bottom-left corner of the captured artwork, in the node's local shader coordinates. */
  origin: Vector
  nodeSize: Size
}

export interface FragmentMotion {
  /** Elapsed on-screen playback time in seconds. Raster export starts at zero. */
  time?: number
  /** Shader-local coordinates, measured from the bottom-left. */
  pointer?: Vector
}

/** The host supplies a GLSL runner for tightly packed, unpremultiplied sRGB RGBA. */
export type FragmentEffectRenderer = (
  shader: FragmentShader,
  input: ShaderPixels,
  logicalSize: Size,
  backdrop?: ShaderPixels,
  paint?: FragmentMotion & {
    shape?: Uint8Array
    textures?: ReadonlyMap<string, ShaderPaintTexture>
  }
) => Uint8Array

export const MAX_TEXTURE_EDGE = 4096
export const MAX_TEXTURE_PIXELS = 4_194_304

export interface ShaderRaster {
  info: ImageInfo
  logicalSize: Size
  origin: Vector
  nodeSize: Size
}

export function captureArtwork(
  context: SceneCanvas,
  surface: Surface,
  draw: (canvas: Canvas) => void
): Image {
  const { r } = context
  const viewport = r.worldViewport
  const boundedLayers = r.boundEffectLayersToViewport
  const capturing = r.capturingPostEffectArtwork
  r.worldViewport = { x: -1e9, y: -1e9, w: 2e9, h: 2e9 }
  r.boundEffectLayersToViewport = false
  r.capturingPostEffectArtwork = true
  try {
    draw(surface.getCanvas())
    surface.flush()
    return surface.makeImageSnapshot()
  } finally {
    r.worldViewport = viewport
    r.boundEffectLayersToViewport = boundedLayers
    r.capturingPostEffectArtwork = capturing
  }
}

export function renderBackdrop(
  context: SceneCanvas,
  node: SceneNode,
  overlays: RenderOverlays,
  surface: Surface,
  raster: ShaderRaster,
  top: number,
  pixels: BackdropReplay['pixels'] = backdropPixelCache(overlays)
): ShaderPixels {
  const { r } = context
  const { info, origin, nodeSize, logicalSize } = raster
  const { width, height } = info
  const key = JSON.stringify([
    'prefix',
    node.id,
    width,
    height,
    logicalSize,
    origin,
    top,
    nodeSize.width,
    nodeSize.height
  ])
  let data = pixels.get(key)
  if (!data) {
    const canvas = surface.getCanvas()
    const nodeCount = r._nodeCount
    const culledCount = r._culledCount
    canvas.clear(r.ck.TRANSPARENT)
    canvas.save()
    let captured: Image | undefined
    try {
      canvas.scale(width / logicalSize.width, height / logicalSize.height)
      canvas.translate(-origin.x, -top)
      captured = captureArtwork(context, surface, (destination) =>
        drawPainterPrefix(context, destination, node, overlays, pixels)
      )
      const read = captured.readPixels(0, 0, info)
      if (!(read instanceof Uint8Array)) throw new Error('Could not read the shader backdrop.')
      pixels.set(key, read)
      data = read
    } finally {
      captured?.delete()
      canvas.restore()
      r._nodeCount = nodeCount
      r._culledCount = culledCount
    }
  }
  return { width, height, data, origin, nodeSize }
}
