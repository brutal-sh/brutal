import type { FileInfo, WatchEvent } from '@tauri-apps/plugin-fs'
import { useIntervalFn, useTimeoutFn } from '@vueuse/core'

const RECENT_WRITE_MS = 1000
const FILE_POLL_MS = 2000
const TAURI_WATCH_DELAY_MS = 500

type TauriFileWatchOptions = {
  ignoreMetadata?: boolean
  pollOnWatchFailure?: boolean
}

/** Atomic saves create or rename a replacement. A metadata event can be a permissions change. */
function canReloadFile(
  { type }: WatchEvent,
  lastWriteTime: number,
  { ignoreMetadata }: TauriFileWatchOptions
) {
  if (type === 'other') return false
  if (typeof type === 'object') {
    if ('access' in type) return false
    if (ignoreMetadata && 'modify' in type && type.modify.kind === 'metadata') return false
  }
  return Date.now() - lastWriteTime >= RECENT_WRITE_MS
}

export function shouldReloadFile(
  event: WatchEvent,
  path: string,
  lastWriteTime: number,
  options: TauriFileWatchOptions = {}
) {
  return event.paths.includes(path) && canReloadFile(event, lastWriteTime, options)
}

export function sameWatchDirectory(
  left: Pick<FileInfo, 'dev' | 'ino' | 'isDirectory'>,
  right: Pick<FileInfo, 'dev' | 'ino' | 'isDirectory'>
) {
  return (
    left.isDirectory &&
    right.isDirectory &&
    Number.isSafeInteger(left.dev) &&
    Number.isSafeInteger(left.ino) &&
    (left.ino ?? 0) > 0 &&
    left.dev === right.dev &&
    left.ino === right.ino
  )
}

function pollTauriFile(
  read: () => Promise<FileInfo>,
  previous: FileInfo,
  getLastWriteTime: () => number,
  reloadFromDisk: () => void
) {
  let active = true
  const { start, stop } = useTimeoutFn(() => void check(), FILE_POLL_MS, { immediate: false })

  async function check() {
    const next = await read().catch(() => null)
    if (!active) return
    start()
    if (!next?.isFile) return
    const changed =
      next.mtime?.getTime() !== previous.mtime?.getTime() ||
      next.size !== previous.size ||
      next.ino !== previous.ino ||
      next.dev !== previous.dev
    previous = next
    if (changed && Date.now() - getLastWriteTime() >= RECENT_WRITE_MS) reloadFromDisk()
  }

  start()
  return () => {
    active = false
    stop()
  }
}

export async function watchTauriFile(
  filePath: string,
  getLastWriteTime: () => number,
  reloadFromDisk: () => void,
  options: TauriFileWatchOptions = {}
) {
  const [{ watchImmediate, stat }, { basename, dirname, resolve }] = await Promise.all([
    import('@tauri-apps/plugin-fs'),
    import('@tauri-apps/api/path')
  ])
  const path = await resolve(filePath)
  const folder = await dirname(path)
  const name = await basename(path)
  const identity = await stat(folder).catch(() => null)
  let active = true
  const isActive = () => active
  const reload = useTimeoutFn(
    () => {
      if (isActive() && Date.now() - getLastWriteTime() >= RECENT_WRITE_MS) reloadFromDisk()
    },
    TAURI_WATCH_DELAY_MS,
    { immediate: false }
  )
  async function onEvent(event: WatchEvent) {
    const lastWrite = getLastWriteTime()
    if (!isActive() || !canReloadFile(event, lastWrite, options)) return
    let matches = shouldReloadFile(event, path, lastWrite, options)
    // Native events can spell a watched parent through a different alias, such as /private/var.
    if (!matches && identity)
      for (const changed of event.paths) {
        if (!isActive()) return
        if ((await basename(changed).catch(() => null)) !== name) continue
        const parent = await dirname(changed)
          .then(stat)
          .catch(() => null)
        if (parent && sameWatchDirectory(identity, parent)) {
          matches = true
          break
        }
      }
    if (isActive() && matches && canReloadFile(event, getLastWriteTime(), options)) reload.start()
  }
  // The plugin's debounced watcher synchronously walks the folder to seed its rename cache.
  let unwatch: () => void
  try {
    unwatch = await watchImmediate(folder, (event) => void onEvent(event))
  } catch (error) {
    // The file picker can authorize a document without authorizing its parent folder.
    if (!options.pollOnWatchFailure) throw error
    const initial = await stat(path).catch(() => null)
    if (!initial?.isFile) throw error
    return pollTauriFile(() => stat(path), initial, getLastWriteTime, reloadFromDisk)
  }
  return () => {
    active = false
    reload.stop()
    unwatch()
  }
}

export async function watchBrowserFile(
  fileHandle: FileSystemFileHandle,
  getActiveFileHandle: () => FileSystemFileHandle | null,
  getLastWriteTime: () => number,
  reloadFromDisk: () => void,
  stopWatchingFile: () => void
) {
  let lastModified = (await fileHandle.getFile()).lastModified
  const { pause, resume } = useIntervalFn(
    () => {
      void checkBrowserFileModified(fileHandle)
    },
    FILE_POLL_MS,
    { immediate: false }
  )
  resume()

  async function checkBrowserFileModified(handle: FileSystemFileHandle) {
    if (getActiveFileHandle() !== handle) {
      stopWatchingFile()
      return
    }
    try {
      const file = await handle.getFile()
      if (file.lastModified > lastModified) {
        lastModified = file.lastModified
        if (Date.now() - getLastWriteTime() < RECENT_WRITE_MS) return
        reloadFromDisk()
      }
    } catch {
      stopWatchingFile()
    }
  }

  return pause
}
