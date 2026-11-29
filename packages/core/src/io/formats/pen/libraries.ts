import {
  isDocumentAssetPath,
  linkPenLibraries,
  parsePenDocument,
  penLibraryError,
  type PenDocument,
  type PenLinkedLibraries
} from '@open-pencil/pen'

import type { ReadDocumentInput } from '#core/io/types'

import { recoverLibraryFonts, recoverLibraryImages, resolveLibraryAssets } from './library-assets'

const MAX_LIBRARIES = 16
const MAX_LIBRARY_BYTES = 16 * 1024 * 1024
const MAX_TOTAL_BYTES = 32 * 1024 * 1024

/** The host resolves a local path alongside the consumer. Never fetch a library over the network. */
async function readPenLibraryFile(
  alias: string,
  source: string,
  readAsset: ReadDocumentInput['readAsset'],
  maxBytes = MAX_LIBRARY_BYTES
): Promise<{ design: PenDocument; path: string; bytes: Uint8Array }> {
  let path: string
  try {
    path = decodeURIComponent(source)
  } catch {
    throw penLibraryError(alias, `Invalid linked library path "${source}".`)
  }
  if (
    !isDocumentAssetPath(path) ||
    !path.toLowerCase().endsWith('.lib.pen') ||
    path.includes('\\') ||
    path.includes('\0')
  )
    throw penLibraryError(alias, `"${source}" must name a .lib.pen file in the project folder.`)
  const bytes = await Promise.resolve()
    .then(() => readAsset?.(path, { maxBytes }))
    .catch(() => null)
  if (!bytes?.byteLength || bytes.byteLength > maxBytes)
    throw penLibraryError(
      alias,
      `Could not read linked library "${source}" within the file size limit.`
    )
  try {
    const design = parsePenDocument(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    return { design, path, bytes }
  } catch {
    throw penLibraryError(alias, `Linked library "${source}" is not a valid .pen document.`)
  }
}

export async function readPenLibraries(
  design: PenDocument,
  readAsset: ReadDocumentInput['readAsset']
): Promise<PenLinkedLibraries | undefined> {
  const imports = Object.entries(design.imports ?? {})
  if (!imports.length) return undefined
  if (imports.length > MAX_LIBRARIES)
    throw penLibraryError(
      imports[MAX_LIBRARIES][0],
      `At most ${MAX_LIBRARIES} libraries can be opened at once.`
    )
  const libraries = new Map<string, PenDocument>()
  let total = 0
  for (const [alias, source] of imports) {
    const maxBytes = Math.min(MAX_LIBRARY_BYTES, MAX_TOTAL_BYTES - total)
    const file = await readPenLibraryFile(alias, source, readAsset, maxBytes)
    total += file.bytes.byteLength
    libraries.set(alias, resolveLibraryAssets(alias, file.path, file.design).design)
  }
  return linkPenLibraries(design, libraries)
}

export interface RecoveredPenLibrary {
  design: PenDocument
  bytes: Uint8Array
  images: Awaited<ReturnType<typeof recoverLibraryImages>>
  fonts: Awaited<ReturnType<typeof recoverLibraryFonts>>
}

/** Read snapshot libraries within the same limits as document open. */
export async function recoverPenLibraries(
  imports: PenDocument['imports'],
  read: ReadDocumentInput['readAsset']
): Promise<Map<string, RecoveredPenLibrary>> {
  const recovered = new Map<string, RecoveredPenLibrary>()
  if (!read || !imports) return recovered
  let total = 0
  for (const [alias, source] of Object.entries(imports).slice(0, MAX_LIBRARIES)) {
    try {
      const maxBytes = Math.min(MAX_LIBRARY_BYTES, MAX_TOTAL_BYTES - total)
      const { design, path, bytes } = await readPenLibraryFile(alias, source, read, maxBytes)
      const assets = resolveLibraryAssets(alias, path, design)
      linkPenLibraries({ imports: { [alias]: source }, children: [] }, new Map([[alias, design]]))
      total += bytes.byteLength
      const [images, fonts] = await Promise.all([
        recoverLibraryImages(assets.images, read),
        recoverLibraryFonts(assets.fonts, read)
      ])
      recovered.set(alias, { design, bytes, images, fonts })
    } catch {
      // The snapshot preview will list this source as unavailable.
      continue
    }
  }
  return recovered
}
