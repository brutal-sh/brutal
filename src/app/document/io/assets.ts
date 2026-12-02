import { platform } from '@tauri-apps/plugin-os'

import { IS_TAURI } from '@open-pencil/core/constants'
import type { ReadDocumentInput } from '@open-pencil/core/io'

import { isTauri } from '@/app/tauri/env'
import { readBoundedFile } from '@/app/tauri/files'

/**
 * Reads the files a document opened from `path` names relative to itself, such as a `.pen`
 * document's images, from the document's folder only. A browser has no path to read beside, so
 * documents opened there get none. A path that leaves the folder, through `..` or a link, reads
 * nothing.
 */
export function documentAssetReader(path: string | undefined): ReadDocumentInput['readAsset'] {
  if (!IS_TAURI || !path) return undefined
  return async (relative, options) => {
    const target = await documentAssetPath(path, relative)
    if (target) {
      const { readFile } = await import('@tauri-apps/plugin-fs')
      const read =
        options?.maxBytes === undefined
          ? readFile(target)
          : readBoundedFile(target, options.maxBytes)
      const data = await read.catch(() => null)
      if (data) return data
    }
    // On macOS the picker grants a file under Pen's hidden package directory
    // without granting its siblings through the general filesystem plugin.
    if (!path.toLowerCase().endsWith('.pen') || platform() !== 'macos') return null
    const { invoke } = await import('@tauri-apps/api/core')
    const data = await invoke<ArrayBuffer>('read_managed_pen_asset', {
      document: path,
      relative,
      maxBytes: options?.maxBytes
    }).catch(() => null)
    return data === null ? null : new Uint8Array(data)
  }
}

/** Resolve a document's local asset with the same folder/link boundary for reads and watches. */
export async function documentAssetPath(path: string, relative: string): Promise<string | null> {
  const [{ dirname, join, resolve, sep }, { lstat }] = await Promise.all([
    import('@tauri-apps/api/path'),
    import('@tauri-apps/plugin-fs')
  ])
  const folder = await dirname(path)
  const target = await resolve(folder, relative)
  if (!target.startsWith(folder + sep())) return null
  // A link inside the folder could still lead out of it, so no step of the path may be one.
  let step = folder
  for (const part of target.slice(folder.length + 1).split(sep())) {
    step = await join(step, part)
    const info = await lstat(step).catch(() => null)
    if (!info || info.isSymlink) return null
  }
  return target
}

/** Automatic watches only follow document-local references or files explicitly chosen here. */
export async function documentSourceFilePath(
  url: string,
  documentPath: string | null,
  chosen: boolean
) {
  if (!isTauri() || /^https?:/i.test(url)) return null
  if (url.startsWith('/') || /^file:/i.test(url)) {
    let path = url
    if (/^file:/i.test(url)) {
      const file = new URL(url)
      if (file.hostname) return null
      path = decodeURIComponent(file.pathname)
    }
    if (chosen) return path
    return documentPath ? documentAssetPath(documentPath, path) : null
  }
  return documentPath ? documentAssetPath(documentPath, decodeURIComponent(url)) : null
}
