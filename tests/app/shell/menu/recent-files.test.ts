import { afterEach, expect, test } from 'bun:test'

import { openFileFromPath } from '@/app/shell/menu/files'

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
