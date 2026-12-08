import type { Image } from 'canvaskit-wasm'

import type { SceneNode } from '@open-pencil/scene-graph'
import { imageHeader } from '@open-pencil/scene-graph/images'
import {
  fragmentTextureSources,
  shaderUsesShapeDistance,
  MAX_FRAGMENT_TEXTURE_BYTES,
  MAX_FRAGMENT_TEXTURE_EDGE,
  type FragmentShader
} from '@open-pencil/scene-graph/shaders'

import { ResourceCache } from '#core/cache/resource'
import type { RenderOverlays, SkiaRenderer } from '#core/canvas/renderer'
import { rasterizeShaderShapeMask } from '#core/canvas/shader-shape-mask'

import type { BackdropReplay } from './backdrop'
import {
  MAX_TEXTURE_EDGE,
  MAX_TEXTURE_PIXELS,
  renderBackdrop,
  type ShaderPaintTexture
} from './shader-pixels'
import type { SceneCanvas } from './types'

const MAX_TEXTURE_CACHE_BYTES = 32 * 1024 * 1024
const MAX_INPUT_TEXTURE_BYTES = 64 * 1024 * 1024
const texturesByRenderer = new WeakMap<
  SkiaRenderer,
  ResourceCache<Uint8Array, ShaderPaintTexture>
>()

function decodeTexture(r: SkiaRenderer, encoded: Uint8Array): ShaderPaintTexture {
  let cache = texturesByRenderer.get(r)
  if (!cache) {
    cache = new ResourceCache({
      maxWeight: MAX_TEXTURE_CACHE_BYTES,
      weight: ({ data }) => data.byteLength
    })
    texturesByRenderer.set(r, cache)
  }
  const cached = cache.get(encoded)
  if (cached) return cached
  const image = r.ck.MakeImageFromEncoded(encoded)
  if (!image) throw new Error('Could not decode shader texture.')
  try {
    const width = image.width()
    const height = image.height()
    const data = image.readPixels(0, 0, {
      width,
      height,
      colorType: r.ck.ColorType.RGBA_8888,
      alphaType: r.ck.AlphaType.Unpremul,
      colorSpace: r.ck.ColorSpace.SRGB
    })
    if (!(data instanceof Uint8Array)) throw new Error('Could not read shader texture.')
    const pixels = { width, height, data: new Uint8ClampedArray(data) }
    cache.set(encoded, pixels)
    return pixels
  } finally {
    image.delete()
  }
}

function readTextures({ r, graph }: SceneCanvas, shader: FragmentShader) {
  const sources = fragmentTextureSources(shader)
  if (sources.length === 0) return undefined
  const pixels = new Map<string, ShaderPaintTexture>()
  let inputBytes = 0
  for (const { url } of sources) {
    if (pixels.has(url)) continue
    const hash = Object.hasOwn(shader.textureImages ?? {}, url)
      ? shader.textureImages?.[url]
      : undefined
    const bytes = hash ? graph.images.get(hash) : undefined
    const size = bytes && imageHeader(bytes)
    if (
      !size ||
      bytes.byteLength > MAX_FRAGMENT_TEXTURE_BYTES ||
      Math.max(size.width, size.height) > MAX_FRAGMENT_TEXTURE_EDGE
    )
      throw new Error(`The texture for shader uniform ${url} is unavailable.`)
    inputBytes += size.width * size.height * 4
    if (inputBytes > MAX_INPUT_TEXTURE_BYTES)
      throw new Error('Shader input textures are too large.')
    pixels.set(url, decodeTexture(r, bytes))
  }
  return pixels
}

/** Generate each authored paint at its layer's position, before binding it to that paint. */
export function renderBackdropPaint(
  context: SceneCanvas,
  node: SceneNode,
  overlays: RenderOverlays,
  {
    hash,
    shader,
    cache
  }: {
    hash: string
    shader: FragmentShader
    cache: BackdropReplay['pixels']
  }
): Image | null {
  const { r, canvas, graph } = context
  const { width, height } = node
  if (width <= 0 || height <= 0 || !Number.isFinite(width * height))
    throw new Error('A backdrop shader paint requires positive layer dimensions.')
  const matrix = canvas.getTotalMatrix()
  const scale = Math.min(
    Math.max(1, Math.hypot(matrix[0], matrix[3]), Math.hypot(matrix[1], matrix[4])),
    MAX_TEXTURE_EDGE / Math.max(width, height),
    Math.sqrt(MAX_TEXTURE_PIXELS / (width * height))
  )
  const pixelWidth = Math.max(1, Math.floor(width * scale))
  const pixelHeight = Math.max(1, Math.floor(height * scale))
  const { ck } = r
  const info = {
    width: pixelWidth,
    height: pixelHeight,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB
  }
  const draw = r.fragmentEffectRenderer
  if (!draw) return null
  const motion = r.renderingIsolatedScene
    ? undefined
    : r.backdropMotion?.(graph, node, overlays, shader)
  const key = JSON.stringify([
    'paint',
    node.id,
    hash,
    width,
    height,
    pixelWidth,
    pixelHeight,
    motion?.time,
    motion?.pointer?.x,
    motion?.pointer?.y
  ])
  const paintCache = overlays.backdropPixels ? cache : undefined
  let output = paintCache?.get(key)
  if (!output) {
    const surface = ck.MakeSurface(pixelWidth, pixelHeight)
    if (!surface) throw new Error('Could not allocate the shader paint surface.')
    try {
      const logicalSize = { width, height }
      const raster = { info, logicalSize, origin: { x: 0, y: 0 }, nodeSize: logicalSize }
      const backdrop = renderBackdrop(context, node, overlays, surface, raster, 0, cache)
      const shape = shaderUsesShapeDistance(shader)
        ? rasterizeShaderShapeMask(r, graph, node, info)
        : undefined
      output = draw(shader, backdrop, logicalSize, backdrop, {
        ...motion,
        shape,
        textures: readTextures(context, shader)
      })
      if (output.length !== pixelWidth * pixelHeight * 4)
        throw new Error('Invalid shader paint pixels.')
      paintCache?.set(key, output)
    } finally {
      surface.dispose()
    }
  }
  const image = ck.MakeImage(info, output, pixelWidth * 4)
  if (!image) throw new Error('Could not draw the shader paint.')
  return image
}
