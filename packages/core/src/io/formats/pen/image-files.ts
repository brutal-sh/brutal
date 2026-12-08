import { isDocumentAssetPath } from '@open-pencil/pen'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { imageHeader } from '@open-pencil/scene-graph/images'
import {
  fragmentShaderOf,
  fragmentTextureSources,
  MAX_FRAGMENT_TEXTURE_BYTES,
  MAX_FRAGMENT_TEXTURE_EDGE,
  shaderOfPaint
} from '@open-pencil/scene-graph/shaders'

import type { ReadDocumentInput } from '#core/io/types'

/** Pen writes relative image names as URL paths. Older documents also contain literal paths. */
export async function readPenImageFile(
  read: ReadDocumentInput['readAsset'],
  url: string
): Promise<Uint8Array | null> {
  if (!read || !url || url.includes('\0') || !isDocumentAssetPath(url)) return null

  let path: string
  try {
    path = decodeURIComponent(url)
  } catch {
    // A literal percent is valid in an older filename.
    path = url
  }
  if (path.includes('\0') || !isDocumentAssetPath(path)) return null

  try {
    const bytes = await read(path)
    if (bytes || path === url) return bytes
    return await read(url)
  } catch {
    return null
  }
}

/** Use the same document-relative rules and raster limits for import and live source reload. */
export async function readPenShaderTexture(
  read: ReadDocumentInput['readAsset'],
  url: string
): Promise<Uint8Array | null> {
  if (!read) return null
  const bytes = await readPenImageFile(
    (path) => read(path, { maxBytes: MAX_FRAGMENT_TEXTURE_BYTES }),
    url
  )
  if (!bytes || bytes.byteLength > MAX_FRAGMENT_TEXTURE_BYTES) return null
  const size = imageHeader(bytes)
  return size &&
    size.width > 0 &&
    size.height > 0 &&
    Math.max(size.width, size.height) <= MAX_FRAGMENT_TEXTURE_EDGE
    ? bytes
    : null
}

/** Verify authored URLs against current files without holding a second image store in memory. */
export async function keepExistingPenImageLinks(
  graph: SceneGraph,
  read: NonNullable<ReadDocumentInput['readAsset']>
) {
  const candidates = new Map<string, Set<Uint8Array>>()
  function remember(url: string, hash: string | undefined) {
    const bytes = hash ? graph.images.get(hash) : undefined
    if (!bytes?.length) return
    const images = candidates.get(url) ?? new Set<Uint8Array>()
    images.add(bytes)
    candidates.set(url, images)
  }
  for (const node of graph.getAllNodes()) {
    for (const paint of [...node.fills, ...node.strokes]) {
      const { imageHash, imageSource } = paint
      if (paint.type !== 'IMAGE' || !imageHash) continue
      if (imageSource?.hash === imageHash) remember(imageSource.url, imageHash)
      const shader = shaderOfPaint(node, paint)
      const fragment = shader && fragmentShaderOf(shader.preset)
      if (!fragment?.textureImages) continue
      for (const { url } of fragmentTextureSources(fragment))
        remember(url, fragment.textureImages[url])
    }
  }

  for (const [url, images] of candidates) {
    let maxBytes = 0
    for (const bytes of images) maxBytes = Math.max(bytes.length, maxBytes)
    const existing = await readPenImageFile((path) => read(path, { maxBytes }), url)
    for (const bytes of images) {
      if (existing?.length !== bytes.length || !bytes.every((byte, i) => byte === existing[i])) {
        images.delete(bytes)
      }
    }
  }
  return candidates
}
