import 'fake-indexeddb/auto'
import { afterEach, expect, spyOn, test } from 'bun:test'

import * as nativeFS from '@tauri-apps/plugin-fs'
import * as nativeOS from '@tauri-apps/plugin-os'
import { toUint8Array } from 'js-base64'

import { createDefaultEditorState } from '@open-pencil/core'
import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'
import { SceneGraph } from '@open-pencil/scene-graph'
import { BLACK } from '@open-pencil/scene-graph/constants'
import { computeImageHash } from '@open-pencil/scene-graph/images'

import { readReloadSource } from '@/app/document/io/reload/source'
import { createSaveActions } from '@/app/document/io/save/actions'
import { documentSaveFormat } from '@/app/document/io/save/format'
import * as targets from '@/app/document/io/save/targets'
import { createDocumentSourceState } from '@/app/document/io/source/state'
import { createDocumentWriter } from '@/app/document/io/write'
import { createEditorStore } from '@/app/editor/session/create'
import { recentDocuments } from '@/app/recent-files'
import * as nativeEnvironment from '@/app/tauri/env'

import { asDouble } from '#tests/helpers/doubles'
import { clearTauriMocks, mockTauriIPC } from '#tests/helpers/tauri/mocks'

const io = new IORegistry(BUILTIN_IO_FORMATS)
const restores: Array<() => void> = []
afterEach(() => {
  for (const restore of restores.splice(0)) restore()
})

function fileHandle(name: string, written: Uint8Array[], file?: File) {
  return asDouble<FileSystemFileHandle>({
    name,
    kind: 'file',
    getFile: async () => file ?? new File(['{}'], name),
    createWritable: async () => ({
      write: async (bytes: Uint8Array) => {
        written.push(bytes)
      },
      close: async () => undefined
    })
  })
}

function harness() {
  const source = createDocumentSourceState()
  const state = {
    ...createDefaultEditorState('page'),
    documentName: 'Existing'
  }
  const written: Uint8Array[] = []
  const original = fileHandle('existing.fig', written)
  source.setFileHandle(original)
  source.setDownloadName('existing.fig')
  source.setSourceIdentity({ handle: original, path: null })
  return { source, state, written, original }
}

test('Save writes an imported .pen in place with the real Core writer and readable bytes', async () => {
  const store = createEditorStore()
  const written: Uint8Array[] = []
  const handle = fileHandle('design.pen', written)
  try {
    store.setDocumentSource('design.pen', 'pen', handle)
    const slide = store.graph.createNode('FRAME', store.state.currentPageId, {
      name: 'Saved slide',
      width: 640,
      height: 360
    })
    store.graph.addPage('Empty page')
    const notes = store.graph.addPage('Notes')
    const swatch = store.graph.createNode('RECTANGLE', notes.id, {
      name: 'Swatch',
      width: 24,
      height: 36
    })
    const pages = store.graph.getPages().map(({ id, name }) => ({ id, name }))
    expect(store.hasWritableSource()).toBe(true)
    expect(store.hasUnsavedChanges()).toBe(true)
    expect(await store.saveFigFile()).toBe(true)
    expect(written).toHaveLength(1)
    const imported = await io.readDocument({
      name: 'design.pen',
      data: written[0]
    })
    expect(imported.sourceFormat).toBe('pen')
    expect(imported.graph.getPages().map(({ id, name }) => ({ id, name }))).toEqual(pages)
    expect(imported.graph.getNode(slide.id)).toMatchObject({
      parentId: pages[0].id,
      name: 'Saved slide'
    })
    expect(imported.graph.getChildren(pages[1].id)).toEqual([])
    expect(imported.graph.getNode(swatch.id)).toMatchObject({ parentId: notes.id, name: 'Swatch' })
    expect(store.hasUnsavedChanges()).toBe(false)
    expect(store.getSourceIdentity().handle).toBe(handle)
  } finally {
    store.dispose()
  }
})

test('a new document saves and reopens editable text and pages in its default .brut format', async () => {
  const store = createEditorStore()
  const written: Uint8Array[] = []
  const handle = fileHandle('Untitled.brut', written)
  const picker = spyOn(targets, 'chooseBrowserDocumentSaveHandle').mockResolvedValue(handle)
  restores.push(() => picker.mockRestore())
  try {
    const text = store.graph.createNode('TEXT', store.state.currentPageId, {
      name: 'First save',
      text: 'Keep the source',
      x: 18,
      y: 31,
      width: 160,
      height: 80,
      textAutoResize: 'NONE',
      textDecoration: 'UNDERLINE',
      fontVariations: [{ axis: 'wght', value: 430 }]
    })
    store.graph.addPage('Second page')
    expect(await store.saveFigFile()).toBe(true)
    expect(picker).toHaveBeenCalledWith('Untitled.brut')
    expect(written).toHaveLength(1)
    const reopened = await io.readDocument({
      name: handle.name,
      data: written[0]
    })
    expect(reopened.sourceFormat).toBe('brut')
    expect(reopened.graph.getPages()).toHaveLength(2)
    expect(reopened.graph.getNode(text.id)).toMatchObject({
      type: 'TEXT',
      name: 'First save',
      text: 'Keep the source',
      x: 18,
      y: 31,
      width: 160,
      height: 80,
      textDecoration: 'UNDERLINE',
      fontVariations: [{ axis: 'wght', value: 430 }]
    })
    expect(store.hasUnsavedChanges()).toBe(false)
    store.setDocumentSource(handle.name, reopened.sourceFormat, handle)
    expect(store.hasWritableSource()).toBe(true)
    store.graph.updateNode(text.id, { text: 'Edit and save again' })
    expect(await store.saveFigFile()).toBe(true)
    expect(picker).toHaveBeenCalledTimes(1)
    const overwritten = await io.readDocument({ name: handle.name, data: written[1] })
    expect(overwritten.graph.getNode(text.id)?.text).toBe('Edit and save again')
  } finally {
    store.dispose()
  }
})

test('a loss refusal leaves the .pen file untouched and the document dirty', async () => {
  const store = createEditorStore()
  const written: Uint8Array[] = []
  const handle = fileHandle('design.pen', written)
  try {
    store.setDocumentSource('design.pen', 'pen', handle)
    const page = store.graph.addPage('Second page')
    store.graph.createNode('LINE', page.id, { name: 'Legacy line', width: 24, height: 0 })
    expect(await store.saveFigFile()).toBe(false)
    expect(written).toEqual([])
    expect(store.hasUnsavedChanges()).toBe(true)
    expect(store.getSourceIdentity().handle).toBe(handle)
  } finally {
    store.dispose()
  }
})

test('Save As chooses .pen encoding, but a refused export preserves the previous target', async () => {
  const { source, state, written, original } = harness()
  const chosen = fileHandle('new.pen', written)
  const picker = spyOn(targets, 'chooseBrowserDocumentSaveHandle').mockResolvedValue(chosen)
  restores.push(() => picker.mockRestore())
  let figBuilds = 0
  const actions = createSaveActions({
    ...source,
    state,
    version: () => 3,
    buildDocument: (format) => {
      if (format === 'pen') throw new Error('Unsupported feature')
      figBuilds++
      return { data: new Uint8Array([1]) }
    },
    startWatchingFile: () => undefined
  })
  await expect(actions.saveFigFileAs()).rejects.toThrow('Unsupported feature')
  expect(figBuilds).toBe(0)
  expect(written).toEqual([])
  expect(source.getFileHandle()).toBe(original)
  expect(source.getDownloadName()).toBe('existing.fig')
  expect(source.getSavedVersion()).toBe(0)
  expect(state.documentName).toBe('Existing')
})

test('cancelling the picker does not encode, download or retarget the document', async () => {
  const { source, state, written, original } = harness()
  const picker = spyOn(targets, 'chooseBrowserDocumentSaveHandle').mockRejectedValue(
    new DOMException('Cancelled', 'AbortError')
  )
  restores.push(() => picker.mockRestore())
  let built = false
  const actions = createSaveActions({
    ...source,
    state,
    version: () => 3,
    buildDocument: () => {
      built = true
      return { data: new Uint8Array([1]) }
    },
    startWatchingFile: () => undefined
  })
  expect(await actions.saveFigFileAs()).toBe(false)
  expect(built).toBe(false)
  expect(written).toEqual([])
  expect(source.getFileHandle()).toBe(original)
})

test('the final writer rejects FIG bytes directed at a .pen destination', async () => {
  const source = createDocumentSourceState()
  const written: Uint8Array[] = []
  source.setFileHandle(fileHandle('design.pen', written))
  const writer = createDocumentWriter({
    ...source,
    state: { documentName: 'Design' }
  })
  await expect(writer(new Uint8Array([1]), 2, 'fig')).rejects.toThrow('changed format')
  expect(written).toEqual([])
  expect(source.getSavedVersion()).toBe(0)
})

test('reload reads the actual .pen format from a browser file handle', async () => {
  const graph = new SceneGraph()
  graph.createNode('RECTANGLE', graph.getPages()[0].id, {
    name: 'Reloaded',
    width: 100,
    height: 50
  })
  const result = await io.writeDocument('pen', graph)
  const file = new File(
    [typeof result.data === 'string' ? result.data : new Uint8Array(result.data)],
    'design.pen'
  )
  const reloaded = await readReloadSource({
    documentName: 'Design',
    filePath: null,
    fileHandle: fileHandle('design.pen', [], file)
  })
  expect(reloaded?.getChildren(reloaded.getPages()[0].id)[0].name).toBe('Reloaded')
})

test('local format selection rejects unrelated extensions and accepts case-insensitive PEN', () => {
  expect(documentSaveFormat('drawing.BRUT')).toBe('brut')
  expect(documentSaveFormat('drawing.PEN')).toBe('pen')
  expect(documentSaveFormat('drawing.fig')).toBe('fig')
  expect(documentSaveFormat('Untitled')).toBe('fig')
  expect(() => documentSaveFormat('drawing.png')).toThrow('.brut, .pen, or .fig')
})

test('autosave writes .pen bytes after a real document edit', async () => {
  const store = createEditorStore()
  const written: Uint8Array[] = []
  let resolveWrite: (bytes: Uint8Array) => void = () => undefined
  const write = new Promise<Uint8Array>((resolve) => {
    resolveWrite = resolve
  })
  const handle = fileHandle('autosave.pen', written)
  const createWritable = spyOn(handle, 'createWritable').mockImplementation(async () =>
    asDouble<FileSystemWritableFileStream>({
      write: async (bytes: Uint8Array) => {
        written.push(bytes)
        resolveWrite(bytes)
      },
      close: async () => undefined
    })
  )
  try {
    store.setDocumentSource('autosave.pen', 'pen', handle)
    store.state.autosaveEnabled = true
    store.graph.createNode('RECTANGLE', store.state.currentPageId, {
      name: 'Automatic',
      width: 40,
      height: 30
    })
    const bytes = await write
    const reopened = await io.readDocument({
      name: 'autosave.pen',
      data: bytes
    })
    expect(reopened.sourceFormat).toBe('pen')
    expect(reopened.graph.getChildren(reopened.graph.getPages()[0].id)[0].name).toBe('Automatic')
  } finally {
    createWritable.mockRestore()
    store.dispose()
  }
}, 6000)

test('storage refuses .pen encoding before persistence or a saved-version update', async () => {
  const source = createDocumentSourceState()
  source.setStorageBinding({
    providerId: 's3-compatible',
    documentId: 'stored'
  })
  const writer = createDocumentWriter({
    ...source,
    state: { documentName: 'Stored' }
  })
  await expect(writer(new Uint8Array([1]), 4, 'pen')).rejects.toThrow(
    'Storage documents must use FIG encoding'
  )
  expect(source.getSavedVersion()).toBe(0)
})

test('a successful native Save immediately remembers its local path', async () => {
  const previous = recentDocuments.value
  const native = spyOn(nativeEnvironment, 'isTauri').mockReturnValue(true)
  const platform = spyOn(nativeOS, 'platform').mockReturnValue('linux')
  const write = spyOn(nativeFS, 'writeFile').mockResolvedValue(undefined)
  const store = createEditorStore()
  try {
    store.setDocumentSource('history.pen', 'pen', undefined, '/native/history.pen')
    store.createShape('RECTANGLE', 0, 0, 100, 50)
    expect(await store.saveFigFile()).toBe(true)
    expect(write).toHaveBeenCalledTimes(1)
    expect(recentDocuments.value[0]).toMatchObject({
      kind: 'local',
      path: '/native/history.pen'
    })
  } finally {
    store.dispose()
    native.mockRestore()
    platform.mockRestore()
    write.mockRestore()
    recentDocuments.value = previous
  }
})

test('native Pen Save writes an image before publishing the new document bytes', async () => {
  const png = toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADElEQVR4nGP8zwACAAYIAQFazwZIAAAAAElFTkSuQmCC'
  )
  const imageHash = computeImageHash(png)
  const native = spyOn(nativeEnvironment, 'isTauri').mockReturnValue(true)
  const platform = spyOn(nativeOS, 'platform').mockReturnValue('macos')
  const path = '/native/picture.pen'
  const writes: string[] = []
  let blocked = true
  await mockTauriIPC((command, data, options) => {
    if (command === 'write_pen_image') {
      writes.push(command)
      expect(data).toEqual(png)
      expect(options).toEqual({
        headers: { path: encodeURIComponent(path), asset: `brutal-image-${imageHash}.png` }
      })
      if (blocked) throw new Error('Image path already exists with different bytes')
    }
    if (command === 'replace_document_file') {
      writes.push(command)
      if (!(data instanceof Uint8Array)) throw new Error('Expected encoded file')
      expect(new TextDecoder().decode(data)).toContain(`./brutal-image-${imageHash}.png`)
    }
    return null
  })
  const store = createEditorStore()
  const previous = recentDocuments.value
  try {
    store.setDocumentSource('picture.pen', 'pen', undefined, path)
    store.graph.images.set(imageHash, png)
    store.graph.createNode('RECTANGLE', store.state.currentPageId, {
      width: 100,
      height: 50,
      fills: [{ type: 'IMAGE', color: BLACK, opacity: 1, visible: true, imageHash }]
    })
    expect(await store.saveFigFile()).toBe(false)
    expect(store.hasUnsavedChanges()).toBe(true)
    expect(writes).toEqual(['write_pen_image'])
    blocked = false
    expect(await store.saveFigFile()).toBe(true)
    expect(store.hasUnsavedChanges()).toBe(false)
    expect(writes).toEqual(['write_pen_image', 'write_pen_image', 'replace_document_file'])
  } finally {
    store.dispose()
    native.mockRestore()
    platform.mockRestore()
    recentDocuments.value = previous
    await clearTauriMocks()
  }
})
