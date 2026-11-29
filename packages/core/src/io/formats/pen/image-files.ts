import { isDocumentAssetPath } from '@open-pencil/pen'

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
