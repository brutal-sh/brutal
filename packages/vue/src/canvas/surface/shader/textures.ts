import type { SceneGraph } from '@open-pencil/scene-graph'
import { imageHeader } from '@open-pencil/scene-graph/images'
import {
  fragmentTextureSources,
  MAX_FRAGMENT_TEXTURE_BYTES,
  MAX_FRAGMENT_TEXTURE_EDGE,
  type FragmentShader
} from '@open-pencil/scene-graph/shaders'

/** Decode only the images the document loader has already admitted to the graph. */
export async function decodeFragmentTextures(shader: FragmentShader, graph?: SceneGraph) {
  const textures = new Map<string, ImageData>()
  for (const { url } of fragmentTextureSources(shader)) {
    if (textures.has(url)) continue
    const hash = Object.hasOwn(shader.textureImages ?? {}, url)
      ? shader.textureImages?.[url]
      : undefined
    const bytes = hash ? graph?.images.get(hash) : undefined
    const size = bytes && imageHeader(bytes)
    if (
      !bytes ||
      bytes.byteLength > MAX_FRAGMENT_TEXTURE_BYTES ||
      !size ||
      size.width <= 0 ||
      size.height <= 0 ||
      Math.max(size.width, size.height) > MAX_FRAGMENT_TEXTURE_EDGE
    )
      throw new Error(`Shader texture could not be read: ${url}`)

    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: size.type }))
    try {
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Could not decode shader textures.')
      context.drawImage(bitmap, 0, 0)
      textures.set(url, context.getImageData(0, 0, bitmap.width, bitmap.height))
    } finally {
      bitmap.close()
    }
  }
  return textures
}
