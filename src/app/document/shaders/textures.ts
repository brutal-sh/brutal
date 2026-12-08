import { readPenShaderTexture, type ReadDocumentInput } from '@open-pencil/core/io'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import { fragmentTextureSources, type FragmentShader } from '@open-pencil/scene-graph/shaders'

export class ShaderTextureReadError extends Error {
  constructor(url: string) {
    super(`Could not read shader texture: ${url}. Restore the file and reload the shader.`)
    this.name = 'ShaderTextureReadError'
  }
}

export interface StagedShaderSource {
  source: string
  images: Map<string, Uint8Array>
  textures: Map<string, FragmentShader['textureImages']>
}

/** Prepare per-paint bindings without changing the open document until the reload commits. */
export async function stageShaderSourceTextures(
  graph: SceneGraph,
  source: string,
  variants: ReadonlyMap<string, FragmentShader>,
  read: ReadDocumentInput['readAsset'],
  signal: AbortSignal
): Promise<StagedShaderSource> {
  const hashes = new Map<string, string>()
  for (const { textureImages } of variants.values()) {
    for (const [url, hash] of Object.entries(textureImages ?? {})) {
      if (graph.images.has(hash)) hashes.set(url, hash)
    }
  }
  const images = new Map<string, Uint8Array>()
  const textures = new Map<string, FragmentShader['textureImages']>()
  for (const [key, { uniforms }] of variants) {
    const bindings: [string, string][] = []
    for (const { url } of fragmentTextureSources({ source, uniforms })) {
      signal.throwIfAborted()
      let hash = hashes.get(url)
      if (!hash) {
        const bytes = await readPenShaderTexture(read, url)
        signal.throwIfAborted()
        if (!bytes) throw new ShaderTextureReadError(url)
        hash = computeImageHash(bytes)
        hashes.set(url, hash)
        images.set(hash, bytes)
      }
      bindings.push([url, hash])
    }
    textures.set(key, bindings.length ? Object.fromEntries(bindings) : undefined)
  }
  return { source, images, textures }
}
