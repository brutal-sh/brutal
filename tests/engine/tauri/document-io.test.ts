import { afterEach, expect, spyOn, test } from 'bun:test'

import * as nativeOS from '@tauri-apps/plugin-os'

import { readReloadSource } from '@/app/document/io/reload/source'
import {
  chooseTauriDocumentSavePath,
  rememberNativeDocumentSavePath
} from '@/app/document/io/save/targets'
import { createDocumentWriter } from '@/app/document/io/write'

import { clearTauriMocks, mockTauriIPC } from '#tests/helpers/tauri/mocks'

const disposals: Array<() => void> = []

afterEach(async () => {
  for (const dispose of disposals.splice(0)) dispose()
  rememberNativeDocumentSavePath('')
  await clearTauriMocks()
  Reflect.deleteProperty(globalThis, 'window')
})

test('reads reload source bytes through plugin-fs', async () => {
  const fixture = await Bun.file('tests/fixtures/circle-text.fig').arrayBuffer()
  await mockTauriIPC((cmd, args) => {
    expect(cmd).toBe('plugin:fs|read_file')
    expect(args).toEqual({ path: '/tmp/document.fig', options: undefined })
    return [...new Uint8Array(fixture)]
  })

  const document = await readReloadSource({
    documentName: 'document',
    filePath: '/tmp/document.fig',
    fileHandle: null
  })

  expect(document?.getPages().length).toBeGreaterThan(0)
})

test.each([
  { platform: 'macos', command: 'replace_document_file', options: {} },
  { platform: 'linux', command: 'plugin:fs|write_file', options: { options: undefined } }
] as const)('writes document bytes through $command on $platform', async (fixture) => {
  const platform = spyOn(nativeOS, 'platform').mockReturnValue(fixture.platform)
  disposals.push(() => platform.mockRestore())
  const calls: Array<{ cmd: string; args: unknown; options: unknown }> = []
  await mockTauriIPC((cmd, args, options) => {
    calls.push({ cmd, args, options })
    return null
  })
  const savedVersions: number[] = []
  const write = createDocumentWriter({
    state: { documentName: 'Document' },
    getFilePath: () => '/tmp/document.fig',
    getFileHandle: () => null,
    getStorageBinding: () => null,
    setSavedVersion: (version) => savedVersions.push(version),
    setLastWriteTime: () => undefined
  })

  await write(new Uint8Array([1, 2, 3]), 42)

  expect(calls).toHaveLength(1)
  expect(calls[0]?.cmd).toBe(fixture.command)
  expect([...new Uint8Array(calls[0]?.args as ArrayBuffer)]).toEqual([1, 2, 3])
  expect(calls[0]?.options).toEqual({
    headers: { path: '%2Ftmp%2Fdocument.fig', ...fixture.options }
  })
  expect(savedVersions).toEqual([42])
})

test('keeps a completed write successful when recovery cleanup fails', async () => {
  const platform = spyOn(nativeOS, 'platform').mockReturnValue('macos')
  disposals.push(() => platform.mockRestore())
  await mockTauriIPC(() => null)
  const savedVersions: number[] = []
  const write = createDocumentWriter({
    state: { documentName: 'Document' },
    getFilePath: () => '/tmp/document.fig',
    getFileHandle: () => null,
    getStorageBinding: () => null,
    setSavedVersion: (version) => savedVersions.push(version),
    setLastWriteTime: () => undefined,
    onWriteSuccess: () => Promise.reject(new Error('IndexedDB blocked'))
  })

  await expect(write(new Uint8Array([1]), 17)).resolves.toBe(true)
  expect(savedVersions).toEqual([17])
})

test.each([
  { suggestedName: undefined, defaultPath: 'Untitled.brut', extension: 'brut' },
  { suggestedName: 'Existing.pen', defaultPath: 'Existing.pen', extension: 'pen' },
  { suggestedName: 'Existing.fig', defaultPath: 'Existing.fig', extension: 'fig' }
])('chooses a Tauri save path for $defaultPath through plugin-dialog', async (fixture) => {
  await mockTauriIPC((cmd, args) => {
    if (cmd === 'plugin:path|resolve_directory') return '/home/designer/Documents'
    expect(cmd).toBe('plugin:dialog|save')
    const otherExtensions = ['brut', 'pen', 'fig'].filter((ext) => ext !== fixture.extension)
    expect(args).toMatchObject({
      options: {
        defaultPath: `/home/designer/Documents/${fixture.defaultPath}`,
        filters: [fixture.extension, ...otherExtensions].map((ext) => ({ extensions: [ext] }))
      }
    })
    return `/tmp/${fixture.defaultPath}`
  })

  await expect(chooseTauriDocumentSavePath(fixture.suggestedName)).resolves.toBe(
    `/tmp/${fixture.defaultPath}`
  )
})

test('uses the opened source directory ahead of the last successful Save As folder', async () => {
  rememberNativeDocumentSavePath('/tmp/previous/One.brut')
  await mockTauriIPC((cmd, args) => {
    expect(cmd).toBe('plugin:dialog|save')
    expect(args).toMatchObject({ options: { defaultPath: '/projects/Current.pen' } })
    return null
  })
  await expect(
    chooseTauriDocumentSavePath('Current.pen', '/projects/Current.pen')
  ).resolves.toBeNull()
})

test('a cancelled Save As keeps the last successful folder for new documents', async () => {
  rememberNativeDocumentSavePath('/tmp/saved/One.brut')
  const paths: string[] = []
  await mockTauriIPC((cmd, args) => {
    expect(cmd).toBe('plugin:dialog|save')
    const options = args as { options: { defaultPath: string } }
    paths.push(options.options.defaultPath)
    return null
  })
  await expect(chooseTauriDocumentSavePath()).resolves.toBeNull()
  await expect(chooseTauriDocumentSavePath()).resolves.toBeNull()
  expect(paths).toEqual(['/tmp/saved/Untitled.brut', '/tmp/saved/Untitled.brut'])
})

test('keeps a cancelled native save cancelled', async () => {
  await mockTauriIPC((cmd) =>
    cmd === 'plugin:path|resolve_directory' ? '/home/designer/Documents' : null
  )
  await expect(chooseTauriDocumentSavePath()).resolves.toBeNull()
})
