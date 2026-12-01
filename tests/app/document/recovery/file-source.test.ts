import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, test } from 'bun:test'

import { IDBFactory } from 'fake-indexeddb'
import { ref } from 'vue'

import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'
import { ownsInstanceChildren, syncInstance } from '@open-pencil/scene-graph/instances'

import { createDocumentRecovery } from '@/app/document/recovery/controller'
import { createIdbRecoveryStore } from '@/app/document/recovery/idb'
import { createMemoryRecoveryStore } from '@/app/document/recovery/memory'
import { parseRecoveryFileSource } from '@/app/document/recovery/metadata'
import {
  getRecoveryStore,
  isRecoveryStoreMemoryFallback,
  resetRecoveryStoreForTests
} from '@/app/document/recovery/store'
import { createEditorStore } from '@/app/editor/session/create'
import { showRecoverySnapshot } from '@/app/tabs/open/recovery'

const originalFactory = indexedDB
const source = { fileName: 'original.pen', identity: { handle: null, path: '/owned/original.pen' } }

beforeEach(() => {
  resetRecoveryStoreForTests()
  globalThis.indexedDB = new IDBFactory()
})
afterEach(() => {
  resetRecoveryStoreForTests()
  globalThis.indexedDB = originalFactory
})

for (const [name, createStore] of Object.entries({
  memory: createMemoryRecoveryStore,
  indexedDB: createIdbRecoveryStore
})) {
  test(`${name} retains a native source digest and reads earlier backups without it`, async () => {
    const store = createStore()
    const legacy = {
      id: 'file',
      documentName: 'Original',
      source,
      figBytes: new Uint8Array([1, 2])
    }
    const current = {
      ...legacy,
      id: 'current',
      source: {
        ...source,
        nativeHash: 'ee9040f65c341855e070ff438eb0ea9d5b831b2a2c270fb7ef592d750408e3b3'
      }
    }
    await store.write(legacy)
    await store.write(current)
    await store.write({ id: 'draft', documentName: 'Draft', figBytes: new Uint8Array([3]) })
    expect(await store.read('file')).toMatchObject(legacy)
    expect((await store.read('file'))?.source?.nativeHash).toBeUndefined()
    expect(await store.read('current')).toMatchObject(current)
    expect((await store.read('draft'))?.source).toBeUndefined()
    expect((await store.list()).filter((snapshot) => snapshot.source === undefined)).toHaveLength(1)
  })

  test(`${name} rejects an invalid new identity without replacing the retained backup`, async () => {
    const store = createStore()
    const file = { id: 'file', documentName: 'Original', source, figBytes: new Uint8Array([1, 2]) }
    await store.write(file)
    await expect(
      store.write({
        ...file,
        figBytes: new Uint8Array([9]),
        source: {
          ...source,
          identity: { handle: null, path: 'https://untrusted.example/file.pen' }
        }
      })
    ).rejects.toThrow('Recovery file identity is invalid')
    expect(await store.read('file')).toMatchObject(file)
  })
}

test('file backup origins reject missing capabilities, forged handles and mismatched filenames', () => {
  for (const invalid of [
    { ...source, identity: { handle: null, path: null } },
    { ...source, identity: { handle: { kind: 'file', name: 'original.pen' }, path: null } },
    { ...source, fileName: 'different.fig' },
    { ...source, identity: { handle: null, path: '/owned/original.pen\0' } }
  ])
    expect(() => parseRecoveryFileSource(invalid)).toThrow('Recovery file identity is invalid')
  expect(parseRecoveryFileSource(source)).toEqual(source)
})

test('local file edits persist while a provisional managed save keeps the prior backup', async () => {
  const store = createMemoryRecoveryStore()
  const version = ref(0)
  const managed = ref(false)
  const recovery = createDocumentRecovery({
    state: { documentName: 'Original' },
    version: () => version.value,
    hasWritableSource: () => true,
    getSource: () => (managed.value ? null : source),
    buildSnapshot: () => new Uint8Array([version.value]),
    recoveryId: 'owned',
    store
  })
  try {
    version.value = 1
    await recovery.persistNow()
    expect(await store.read('owned')).toMatchObject({ source, figBytes: new Uint8Array([1]) })
    managed.value = true
    version.value = 2
    await recovery.persistNow()
    expect((await store.read('owned'))?.figBytes).toEqual(new Uint8Array([1]))
    managed.value = false
    await recovery.persistNow()
    expect(await store.read('owned')).toMatchObject({ source, figBytes: new Uint8Array([2]) })
  } finally {
    recovery.disposeRecovery()
  }
})

test('editor persists authored children by graph and continues to read older FIG backups', async () => {
  const io = new IORegistry(BUILTIN_IO_FORMATS)
  const input = JSON.stringify({
    version: '2.26',
    children: [
      {
        id: 'page',
        type: 'page',
        children: [
          {
            id: 'source',
            type: 'frame',
            reusable: true,
            children: [{ id: 'default', type: 'text', content: 'Default' }]
          },
          {
            id: 'instance',
            type: 'ref',
            ref: 'source',
            children: [{ id: 'authored', type: 'text', content: 'Original' }]
          }
        ]
      }
    ]
  })
  const { graph } = await io.readDocument({
    name: 'recovery.pen',
    data: new TextEncoder().encode(input)
  })
  const legacy = {
    id: 'older',
    documentName: 'Older FIG backup',
    figBytes: new Uint8Array([1, 2, 3]),
    layerIds: [['0:1', 'original-layer']] satisfies [string, string][]
  }
  await getRecoveryStore().write(legacy)
  const editor = createEditorStore(graph)
  const freshEditor = createEditorStore()
  const stopPresentation = freshEditor.onPreparationEvent('preparation:updated', (preparation) => {
    if (preparation.phase === 'preparing-render')
      freshEditor.preparationController.acknowledgePresentation(freshEditor.state.sceneVersion)
  })
  try {
    editor.graph.updateNode('authored', { text: 'Unsaved edit' })
    await editor.persistRecoveryNow()
    const restarted = createIdbRecoveryStore()
    const latest = await restarted.read(editor.getRecoveryId())
    expect(await restarted.read(legacy.id)).toMatchObject({ ...legacy, formatVersion: 1 })
    expect(await restarted.list()).toContainEqual(
      expect.objectContaining({
        id: editor.getRecoveryId(),
        formatVersion: 2
      })
    )
    if (!latest?.graph) throw new Error('Expected editable graph recovery')
    expect(latest.formatVersion).toBe(2)
    expect(latest.byteLength).toBeUndefined()
    expect(latest.layerIds).toBeUndefined()
    const preparation = freshEditor.preparationController.begin({
      kind: 'recovery-restore',
      subject: latest.documentName
    })
    await showRecoverySnapshot(freshEditor, preparation, latest)
    const restored = freshEditor.graph
    const linked = restored.getNode('instance')
    if (!linked) throw new Error('Expected linked instance in recovery')
    expect(ownsInstanceChildren(linked)).toBe(true)
    expect(linked.componentId).toBe('source')
    syncInstance(restored, linked.id)
    expect(restored.getChildren(linked.id).map((child) => child.text)).toEqual(['Unsaved edit'])
  } finally {
    stopPresentation()
    freshEditor.dispose()
    editor.dispose()
  }
})

test('an invalid file origin does not switch valid persistent recovery to a memory-only fallback', async () => {
  const store = getRecoveryStore()
  await store.write({
    id: 'retained',
    documentName: 'Original',
    source,
    figBytes: new Uint8Array([1])
  })
  await expect(
    store.write({
      id: 'invalid',
      documentName: 'Invalid',
      figBytes: new Uint8Array([9]),
      source: { ...source, identity: { handle: null, path: 'relative.pen' } }
    })
  ).rejects.toThrow('Recovery file identity is invalid')
  expect(isRecoveryStoreMemoryFallback()).toBe(false)
  expect((await store.read('retained'))?.figBytes).toEqual(new Uint8Array([1]))
  await store.write({ id: 'later', documentName: 'Later', source, figBytes: new Uint8Array([2]) })
  expect((await createIdbRecoveryStore().read('later'))?.figBytes).toEqual(new Uint8Array([2]))
})
