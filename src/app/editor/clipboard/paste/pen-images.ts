import { dirname, join, normalize } from 'pathe'

import { MAX_IMAGE_FETCH_BYTES } from '@open-pencil/core/figma-api'
import type { ReadDocumentInput } from '@open-pencil/core/io'
import { isDocumentAssetPath, parsePenDocument, penAssets } from '@open-pencil/pen'

import { documentAssetReader } from '@/app/document/io/assets'
import { MAX_REMOTE_DOCUMENT_BYTES } from '@/app/document/io/browser'
import { notificationMessages } from '@/app/i18n/notifications'
import { readBoundedFile } from '@/app/tauri/files'

function localPath(value: string): string | null {
  try {
    const url = new URL(value)
    if (url.protocol !== 'file:' || url.host || url.search || url.hash) return null
    return normalize(decodeURIComponent(url.pathname))
  } catch {
    return null
  }
}

function declaredImagePaths(document: string, bytes: Uint8Array) {
  const source = parsePenDocument(new TextDecoder().decode(bytes))
  const paths = new Map<string, string>()
  for (const url of penAssets(source).images) {
    let path: string
    try {
      path = decodeURIComponent(url)
    } catch {
      path = url
    }
    if (path.includes('\0') || !isDocumentAssetPath(path)) continue
    paths.set(normalize(join(dirname(document), path)), path)
  }
  return paths
}

export async function readChosenPenClipboardImages(
  urls: readonly string[],
  document: string,
  source: Uint8Array,
  readAsset: NonNullable<ReadDocumentInput['readAsset']>,
  isCurrent: () => boolean
): Promise<ReadonlyMap<string, Uint8Array>> {
  const images = new Map<string, Uint8Array>()
  const allowed = declaredImagePaths(document, source)
  let remaining = MAX_IMAGE_FETCH_BYTES
  for (const url of urls) {
    const path = localPath(url)
    const relative = path === null ? undefined : allowed.get(path)
    if (relative === undefined || !isCurrent() || remaining <= 0) continue
    const bytes = await readAsset(relative, { maxBytes: remaining })
    if (!bytes) continue
    remaining -= bytes.byteLength
    images.set(url, bytes)
  }
  return images
}

export async function choosePenClipboardImages(
  urls: readonly string[],
  isCurrent: () => boolean
): Promise<ReadonlyMap<string, Uint8Array>> {
  if (!isCurrent() || !urls.some((url) => localPath(url) !== null)) return new Map()
  const { open } = await import('@tauri-apps/plugin-dialog')
  const document = await open({
    title: notificationMessages.get().choosePenClipboardSource,
    filters: [{ name: 'Pen', extensions: ['pen'] }],
    multiple: false
  })
  if (!document || !isCurrent() || !document.toLowerCase().endsWith('.pen')) return new Map()
  const readAsset = documentAssetReader(document)
  if (!readAsset) return new Map()
  try {
    const source = await readBoundedFile(document, MAX_REMOTE_DOCUMENT_BYTES)
    return await readChosenPenClipboardImages(urls, document, source, readAsset, isCurrent)
  } catch {
    return new Map()
  }
}
