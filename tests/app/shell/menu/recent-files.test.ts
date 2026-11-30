import { afterEach, expect, test } from 'bun:test'

import { createDeferred } from '@/app/runtime/deferred'
import { openFileFromPath } from '@/app/shell/menu/files'
import { closeTab, createTab, getActiveStore, getActiveTabId, useTabsStore } from '@/app/tabs'

import { clearTauriMocks, mockTauriIPC } from '#tests/helpers/tauri/mocks'

const recentPath = '/Users/test/.pencil/documents/managed/Design.pen'
const denied = `forbidden path: ${recentPath}`

afterEach(async () => {
  await clearTauriMocks()
  Reflect.deleteProperty(globalThis, 'window')
})

test('opens a picker for the exact recent item and treats cancellation as a no-op', async () => {
  const calls: string[] = []
  await mockTauriIPC((cmd, args) => {
    calls.push(cmd)
    if (cmd === 'plugin:fs|read_file') throw new Error(denied)
    expect(cmd).toBe('plugin:dialog|open')
    expect(args).toMatchObject({ options: { defaultPath: recentPath, multiple: false } })
    return null
  })

  await openFileFromPath(recentPath, { reselectIfDenied: true })
  expect(calls).toEqual(['plugin:fs|read_file', 'plugin:dialog|open'])
})

test('retries reading only when the picker returns the same file', async () => {
  const calls: string[] = []
  await mockTauriIPC((cmd, args) => {
    calls.push(cmd)
    if (cmd === 'plugin:dialog|open') return recentPath
    expect(cmd).toBe('plugin:fs|read_file')
    expect(args).toMatchObject({ path: recentPath })
    if (calls.length === 1) throw new Error(denied)
    throw new Error('Selected file could not be read')
  })

  await expect(openFileFromPath(recentPath, { reselectIfDenied: true })).rejects.toThrow(
    'Selected file could not be read'
  )
  expect(calls).toEqual(['plugin:fs|read_file', 'plugin:dialog|open', 'plugin:fs|read_file'])
})

test('file opens outside Recents keep their existing permission errors', async () => {
  await mockTauriIPC((cmd) => {
    expect(cmd).toBe('plugin:fs|read_file')
    throw new Error(denied)
  })

  await expect(openFileFromPath(recentPath)).rejects.toThrow(denied)
})

test('cancels a native open during reading and can immediately retry its path', async () => {
  const readStarted = createDeferred<undefined>()
  const pendingRead = createDeferred<Uint8Array>()
  let reads = 0
  await mockTauriIPC((cmd) => {
    expect(cmd).toBe('plugin:fs|read_file')
    reads++
    if (reads === 2) throw new Error('Retried the cancelled path')
    readStarted.resolve(undefined)
    return pendingRead.promise
  })

  const anchor = createTab()
  anchor.store.createShape('RECTANGLE', 0, 0, 50, 40)
  const opening = openFileFromPath(recentPath, { reselectIfDenied: true })
  try {
    await readStarted.promise
    const active = getActiveStore()
    expect(active).not.toBe(anchor.store)
    expect(active.state.preparation).toMatchObject({ phase: 'reading', subject: 'Design.pen' })
    const loadingTab = useTabsStore().tabs.value.find((tab) => tab.isActive)
    expect(loadingTab).toMatchObject({ name: 'Design', isPreparing: true })
    await closeTab(getActiveTabId())

    const retry = openFileFromPath(recentPath)
    await expect(retry).rejects.toThrow('Retried the cancelled path')
    await opening
    // The underlying desktop call can still reject after the app has abandoned the open.
    pendingRead.reject(new Error(denied))
    await Promise.resolve()

    expect(reads).toBe(2)
    expect(getActiveStore()).toBe(anchor.store)
    expect(anchor.store.hasUnsavedChanges()).toBe(true)
  } finally {
    pendingRead.reject(new Error('Test read ended'))
    await opening.catch(() => undefined)
    await closeTab(anchor.id, 'discard')
  }
})
