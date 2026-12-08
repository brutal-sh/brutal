import { useFileDialog } from '@vueuse/core'
import { uniq } from 'es-toolkit/array'
import { basename } from 'pathe'
import { decode } from 'ufo'

import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'

import { setOpenPencilOpenFileHandler } from '@/app/browser-bridge'
import {
  resolveBrowserFileURL,
  MAX_REMOTE_DOCUMENT_BYTES,
  readBoundedBody
} from '@/app/document/io/browser'
import { WRITABLE_DOCUMENT_NAME } from '@/app/document/io/names'
import {
  canOpenNativeArtwork,
  MAX_NATIVE_ARTWORK_BYTES,
  NATIVE_ARTWORK_EXTENSIONS,
  nativeArtworkFormat
} from '@/app/document/io/native-artwork'
import { hashNativeSource } from '@/app/document/io/source/native'
import { notificationMessages } from '@/app/i18n/notifications'
import { rememberRecentFile } from '@/app/recent-files'
import { toast } from '@/app/shell/ui'
import { getTabsSnapshot, openFileInNewTab, openNativeFileInNewTab, switchTab } from '@/app/tabs'
import { reopenClosedDocument, type DocumentView } from '@/app/tabs/closed'
import { findTabByFileIdentity } from '@/app/tabs/open/identity'
import { isTauri } from '@/app/tauri/env'
import { readBoundedFile } from '@/app/tauri/files'
import { IS_BROWSER } from '@/constants'

const io = new IORegistry(BUILTIN_IO_FORMATS)
const DOM_DOCUMENT_EXTENSIONS = ['html', 'htm', 'xhtml'] as const
const READABLE_DOCUMENT_EXTENSIONS = uniq([
  ...io.listReadableFormats().flatMap((format) => format.extensions),
  ...DOM_DOCUMENT_EXTENSIONS
])
const DESIGN_FILE_ACCEPT = READABLE_DOCUMENT_EXTENSIONS.map((extension) => `.${extension}`).join(
  ','
)

const fileDialog = useFileDialog({
  accept: DESIGN_FILE_ACCEPT,
  multiple: true,
  reset: true
})

fileDialog.onChange((files) => {
  if (!files) return
  void openDesignFileBatch(
    files,
    (file) => file.name,
    (file) => openDesignFile(file)
  )
})

/**
 * Opens a picked or dropped document in a new tab, rejecting formats OpenPencil cannot read.
 * A file system handle, when the browser provides one, lets the tab save back to the file.
 */
export async function openDesignFile(file: File, handle?: FileSystemFileHandle): Promise<void> {
  assertSupportedDesignFile(file.name)
  await openFileInNewTab(file, handle)
}

if (IS_BROWSER && 'window' in globalThis) {
  setOpenPencilOpenFileHandler(async (path: string) => {
    await openBrowserFileFromURL(resolveBrowserFileURL(path))
  })
}

/**
 * The file name a URL ends in, decoded, so `my%20design.fig` opens as "my design"; a malformed
 * escape stays as written.
 */
function fileNameFromURL(url: URL): string {
  return decode(basename(url.pathname)) || 'file.fig'
}

/** Fetches a document over HTTP and opens it in a new tab. Browser builds only. */
export async function openBrowserFileFromURL(url: URL, init?: RequestInit): Promise<void> {
  // The cap needs a controller of its own, so a caller's signal is combined with it
  // rather than replaced: dropping it would leave the caller unable to cancel.
  const controller = new AbortController()
  const signal = init?.signal
    ? AbortSignal.any([init.signal, controller.signal])
    : controller.signal
  const response = await fetch(url, { ...init, signal })
  if (!response.ok)
    throw new Error(`Failed to fetch file: ${response.status} ${response.statusText}`)
  const bytes = await readBoundedBody(response, MAX_REMOTE_DOCUMENT_BYTES, {
    onExceeded: () => controller.abort()
  })
  if (bytes.byteLength === 0) {
    throw new Error('Failed to fetch file: the response carried no body')
  }
  const name = fileNameFromURL(url)
  assertSupportedDesignFile(name)
  const file = new File([bytes], name, { type: 'application/octet-stream' })
  await openFileInNewTab(file, undefined, url.href)
}

function isSupportedDesignFile(fileName: string): boolean {
  const lowerName = fileName.toLowerCase()
  return (
    nativeArtworkFormat(fileName) !== undefined ||
    io.findReader(fileName) !== null ||
    DOM_DOCUMENT_EXTENSIONS.some((extension) => lowerName.endsWith(`.${extension}`))
  )
}

function assertSupportedDesignFile(fileName: string): void {
  if (!isSupportedDesignFile(fileName)) {
    throw new Error(`Unsupported document format: ${fileName}`)
  }
}

export async function openDesignFileBatch<T>(
  items: Iterable<T>,
  displayName: (item: T) => string,
  openItem: (item: T) => Promise<void>
): Promise<void> {
  for (const item of items) {
    try {
      await openItem(item)
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') continue
      reportOpenFileFailure(displayName(item), error)
    }
  }
}

function reportOpenFileFailure(name: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error)
  console.error(`Failed to open ${name}:`, error)
  toast.error(notificationMessages.get().openFileFailed({ name, error: detail }))
}

export async function readTauriDesignFile(path: string) {
  assertSupportedDesignFile(path)
  const maxBytes = nativeArtworkFormat(path)
    ? MAX_NATIVE_ARTWORK_BYTES
    : io.findReader(path)?.maxReadBytes
  const bytes =
    maxBytes === undefined
      ? await (await import('@tauri-apps/plugin-fs')).readFile(path)
      : await readBoundedFile(path, maxBytes)
  return { name: basename(path) || 'file.fig', data: bytes }
}

export async function chooseTauriOpenPaths(): Promise<string[]> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const extensions = canOpenNativeArtwork()
    ? [...READABLE_DOCUMENT_EXTENSIONS, ...NATIVE_ARTWORK_EXTENSIONS]
    : READABLE_DOCUMENT_EXTENSIONS
  const paths = await open({
    filters: [{ name: 'Design file', extensions }],
    multiple: true
  })
  if (!paths) return []
  return typeof paths === 'string' ? [paths] : paths
}

type NativeOpenOptions = {
  reselectIfDenied?: boolean
  /** Read first and confirm the requester is still in front before opening a tab. */
  confirmAfterRead?: () => boolean
}

async function reselectRecentFile(path: string): Promise<boolean> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const title = notificationMessages.get().reselectRecentFile({ name: basename(path) })
  const selected = await open({ title, defaultPath: path, multiple: false })
  if (selected === path) return true
  if (selected) toast.warning(title)
  return false
}

async function readNativeOpen(path: string, signal: AbortSignal, options?: NativeOpenOptions) {
  const read = async () => {
    const file = await readTauriDesignFile(path)
    signal.throwIfAborted()
    const nativeHash = WRITABLE_DOCUMENT_NAME.test(path)
      ? await hashNativeSource(file.data)
      : undefined
    signal.throwIfAborted()
    return { file, nativeHash }
  }

  try {
    return await read()
  } catch (error) {
    signal.throwIfAborted()
    const message = error instanceof Error ? error.message : String(error)
    if (!options?.reselectIfDenied || !message.startsWith('forbidden path: ')) throw error
    const reselected = await reselectRecentFile(path)
    signal.throwIfAborted()
    if (!reselected) throw new DOMException('File open cancelled', 'AbortError')
    return read()
  }
}

async function openLocalDocumentFromPath(
  path: string,
  options?: NativeOpenOptions,
  view?: DocumentView
): Promise<boolean> {
  if (!isTauri()) return false
  assertSupportedDesignFile(path)
  try {
    const read = (signal: AbortSignal) => readNativeOpen(path, signal, options)
    let opened = read
    if (options?.confirmAfterRead) {
      const result = await read(new AbortController().signal)
      if (!options.confirmAfterRead()) return false
      opened = async (signal) => {
        signal.throwIfAborted()
        return result
      }
    }
    await openNativeFileInNewTab(basename(path) || 'file.fig', path, opened, view)
    rememberRecentFile(path)
    return true
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return false
    throw error
  }
}

export async function openFileFromPath(path: string, options?: NativeOpenOptions): Promise<void> {
  await openLocalDocumentFromPath(path, options)
}

export async function reopenClosedTab(): Promise<void> {
  let firstFailure: { path: string; error: unknown } | undefined
  await reopenClosedDocument(async ({ path, view }) => {
    try {
      const opened = await openLocalDocumentFromPath(path, { reselectIfDenied: true }, view)
      return opened ? 'opened' : 'cancelled'
    } catch (error) {
      firstFailure ??= { path, error }
      return 'failed'
    }
  })
  if (firstFailure) {
    const { path, error } = firstFailure
    reportOpenFileFailure(basename(path) || path, error)
  }
}

/** Focuses the tab already showing this path without touching the disk. */
export async function activateTabForPath(path: string): Promise<boolean> {
  const tab = await findTabByFileIdentity(getTabsSnapshot(), { handle: null, path })
  if (!tab) return false
  // The tab can close while the identity lookup awaits, and `switchTab` then does nothing:
  // reporting success here would make the caller skip opening the file.
  return switchTab(tab.id)
}

export async function openFileDialog() {
  if (isTauri()) {
    const paths = await chooseTauriOpenPaths()
    await openDesignFileBatch(paths, (path) => basename(path) || path, openFileFromPath)
    return
  }

  if (window.showOpenFilePicker) {
    try {
      const handles = await window.showOpenFilePicker({
        multiple: true,
        types: [
          {
            description: 'Design file',
            accept: {
              'application/octet-stream': ['.fig', '.jam', '.sketch'],
              'application/json': ['.brut', '.pen'],
              'image/svg+xml': ['.svg', '.svgz'],
              'text/html': ['.html', '.htm'],
              'application/xhtml+xml': ['.xhtml'],
              'text/plain': ['.pen']
            }
          }
        ]
      })
      await openDesignFileBatch(
        handles,
        (handle) => handle.name,
        async (handle) => {
          const file = await handle.getFile()
          assertSupportedDesignFile(file.name)
          await openFileInNewTab(file, handle)
        }
      )
      return
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
    }
  }

  fileDialog.open()
}

export async function importFileDialog() {
  await openFileDialog()
}
