import { isDocumentAssetPath } from '@open-pencil/pen'
import type { SceneGraph } from '@open-pencil/scene-graph'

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

/** Verify authored URLs against current files without holding a second image store in memory. */
export async function keepExistingPenImageLinks(
  graph: SceneGraph,
  read: NonNullable<ReadDocumentInput['readAsset']>
) {
  const candidates = new Map<string, Set<Uint8Array>>()
  for (const node of graph.getAllNodes()) {
    for (const paint of [...node.fills, ...node.strokes]) {
      const { imageHash, imageSource } = paint
      if (paint.type !== 'IMAGE' || !imageHash || imageSource?.hash !== imageHash) continue
      const bytes = graph.images.get(imageHash)
      if (!bytes?.length) continue
      const images = candidates.get(imageSource.url) ?? new Set<Uint8Array>()
      images.add(bytes)
      candidates.set(imageSource.url, images)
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
