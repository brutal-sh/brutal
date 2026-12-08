import type { Canvas, Image, ImageInfo, Surface } from 'canvaskit-wasm'

import type { Effect, SceneNode } from '@open-pencil/scene-graph'
import { blurEffectSigma } from '@open-pencil/scene-graph/geometry'
import Matrix from '@open-pencil/scene-graph/matrix'
import type { Size, Vector } from '@open-pencil/scene-graph/primitives'
import { fragmentUsesBackground, type FragmentShader } from '@open-pencil/scene-graph/shaders'

import type { RenderOverlays } from '#core/canvas/renderer'
import { subtreeVisualBounds } from '#core/canvas/renderer/visual-bounds'

import { backdropPixelCache, drawPainterPrefix } from './backdrop'
import type { SceneCanvas } from './types'

interface EffectPixels extends Size {
  data: Uint8Array
  /** Bottom-left corner of the captured artwork, in the node's local shader coordinates. */
  origin: Vector
  nodeSize: Size
}

/** The host supplies a GLSL runner for tightly packed, unpremultiplied sRGB RGBA. */
export type FragmentEffectRenderer = (
  shader: FragmentShader,
  input: EffectPixels,
  logicalSize: Size,
  backdrop?: EffectPixels
) => Uint8Array

const MAX_TEXTURE_EDGE = 4096
const MAX_TEXTURE_PIXELS = 4_194_304

export function isActiveShaderEffect({ type, visible, shader }: Effect): boolean {
  return (
    type === 'SHADER' &&
    visible &&
    (!shader || Boolean(shader.url || shader.source || shader.error))
  )
}

function isLayerBlur(effect: Effect): boolean {
  return effect.type === 'LAYER_BLUR' || effect.type === 'FOREGROUND_BLUR'
}

interface EffectRaster {
  info: ImageInfo
  logicalSize: Size
  origin: Vector
  nodeSize: Size
}

function applyBlur(context: SceneCanvas, surface: Surface, image: Image, sigma: number): Image {
  const { r } = context
  const canvas = surface.getCanvas()
  const paint = new r.ck.Paint()
  try {
    paint.setImageFilter(r.getCachedBlur(sigma))
    canvas.clear(r.ck.TRANSPARENT)
    canvas.drawImage(image, 0, 0, paint)
    surface.flush()
    return surface.makeImageSnapshot()
  } finally {
    paint.delete()
  }
}

function applyShader(
  context: SceneCanvas,
  effect: Effect,
  image: Image,
  { info, logicalSize, origin, nodeSize }: EffectRaster,
  backdrop?: EffectPixels
): Image {
  const { r } = context
  if (!effect.shader || !r.fragmentEffectRenderer) {
    throw new Error('Shader effects require a local graphics renderer and a shader source.')
  }
  const data = image.readPixels(0, 0, info)
  if (!(data instanceof Uint8Array)) throw new Error('Could not read shader input pixels.')
  const { width, height } = info
  const output = r.fragmentEffectRenderer(
    effect.shader,
    { width, height, data, origin, nodeSize },
    logicalSize,
    backdrop && fragmentUsesBackground(effect.shader) ? backdrop : undefined
  )
  if (output.length !== width * height * 4) throw new Error('Invalid shader effect pixels.')
  const result = r.ck.MakeImage(info, output, width * 4)
  if (!result) throw new Error('Could not draw the shader effect.')
  return result
}

function captureArtwork(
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

interface PostEffectImage {
  image: Image
  rect: Float32Array
}

function renderBackdrop(
  context: SceneCanvas,
  node: SceneNode,
  overlays: RenderOverlays,
  surface: Surface,
  raster: EffectRaster,
  top: number
): EffectPixels {
  const { r } = context
  const { info, origin, nodeSize, logicalSize } = raster
  const { width, height } = info
  const pixels = backdropPixelCache(overlays)
  const key = JSON.stringify([node.id, width, height, logicalSize, origin])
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

/**
 * Run shader and layer blur passes on the artwork, before applying the layer's own blend and
 * opacity to the destination. Draw the source subtree once, even when the stack has several
 * passes. The caller owns the final image.
 */
export function renderPostEffects(
  context: SceneCanvas,
  node: SceneNode,
  overlays: RenderOverlays,
  draw: (canvas: Canvas) => void
): PostEffectImage | null {
  const effects = node.effects.filter(
    (effect) => isActiveShaderEffect(effect) || (effect.visible && isLayerBlur(effect))
  )
  const { r, graph, canvas } = context
  const { ck } = r
  const bounds = subtreeVisualBounds(graph, node, Matrix.identity(), overlays.rotationPreview)
  const left = Math.floor(bounds.minX)
  const top = Math.floor(bounds.minY)
  const right = Math.ceil(bounds.maxX)
  const bottom = Math.ceil(bounds.maxY)
  const logicalSize = { width: right - left, height: bottom - top }
  const { width, height } = logicalSize
  if (width <= 0 || height <= 0 || !Number.isFinite(width * height)) return null
  const matrix = canvas.getTotalMatrix()
  const scale = Math.min(
    Math.max(1, Math.hypot(matrix[0], matrix[3]), Math.hypot(matrix[1], matrix[4])),
    MAX_TEXTURE_EDGE / Math.max(width, height),
    Math.sqrt(MAX_TEXTURE_PIXELS / (width * height))
  )
  const pixelWidth = Math.max(1, Math.floor(width * scale))
  const pixelHeight = Math.max(1, Math.floor(height * scale))
  const info = {
    width: pixelWidth,
    height: pixelHeight,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB
  }
  const surface = ck.MakeSurface(pixelWidth, pixelHeight)
  if (!surface) throw new Error('Could not allocate shader effect surface.')
  let image: Image | null = null
  try {
    const raster = {
      info,
      logicalSize,
      origin: { x: left, y: node.height - bottom },
      nodeSize: node
    }
    const backdrop = effects.some(({ shader }) => shader && fragmentUsesBackground(shader))
      ? renderBackdrop(context, node, overlays, surface, raster, top)
      : undefined
    const offscreen = surface.getCanvas()
    offscreen.clear(ck.TRANSPARENT)
    offscreen.save()
    offscreen.scale(pixelWidth / width, pixelHeight / height)
    offscreen.translate(-left, -top)
    image = captureArtwork(context, surface, draw)
    offscreen.restore()
    for (const effect of effects) {
      const next: Image = isLayerBlur(effect)
        ? applyBlur(context, surface, image, blurEffectSigma(effect) * scale)
        : applyShader(context, effect, image, raster, backdrop)
      image.delete()
      image = next
    }
    const result = { image, rect: ck.LTRBRect(left, top, right, bottom) }
    image = null
    return result
  } finally {
    image?.delete()
    surface.delete()
  }
}
