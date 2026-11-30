import { afterEach, beforeEach, describe, expect, test, vi } from 'bun:test'

import * as figModule from '@open-pencil/core/io/formats/fig'
import * as layoutModule from '@open-pencil/core/layout'
import { SceneGraph } from '@open-pencil/scene-graph'

import { resolveBrowserFileURL } from '@/app/document/io/browser'
import type { DocumentSourceIdentity } from '@/app/document/io/types'
import { getRecoveryStore, resetRecoveryStoreForTests } from '@/app/document/recovery'
import { createMemoryRecoveryStore } from '@/app/document/recovery/memory'
import { openFileFromPath } from '@/app/shell/menu/files'
import {
  closeTab,
  createHomeTab,
  createTab,
  getActiveStore,
  getActiveTabId,
  getTabsSnapshot,
  moveActiveTab,
  openFileInNewTab,
  showNewTab,
  restoreRecoverySnapshot,
  selectDocumentTab,
  switchAdjacentTab,
  switchAdjacentDocumentTab,
  switchTab,
  tabCount,
  withHomePinned,
  type Tab
} from '@/app/tabs'
import { fileIdentitiesMatch, findTabByFileIdentity } from '@/app/tabs/open/identity'

import { expectDefined } from '#tests/helpers/assert'
import { clearTauriMocks, mockTauriIPC } from '#tests/helpers/tauri/mocks'

function setupGlobals() {
  Reflect.defineProperty(globalThis, 'window', {
    value: {
      innerWidth: 1024,
      innerHeight: 768,
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        callback(0)
        return 0
      },
      cancelAnimationFrame: vi.fn(),
      openPencil: {},
      location: { href: 'http://localhost/' },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    },
    configurable: true,
    writable: true
  })
  Reflect.defineProperty(globalThis, 'document', {
    value: { fonts: { add: vi.fn(), ready: Promise.resolve() } },
    configurable: true,
    writable: true
  })
  globalThis.requestAnimationFrame = window.requestAnimationFrame
  globalThis.cancelAnimationFrame = window.cancelAnimationFrame
}

function acknowledgePendingPresentation(): void {
  for (const tab of getTabsSnapshot()) {
    if (tab.store.state.preparation?.phase !== 'preparing-render') continue
    tab.store.preparationController.acknowledgePresentation(tab.store.state.sceneVersion)
  }
}

type FileOpenOutcome = { status: 'fulfilled' } | { status: 'rejected'; reason: unknown }

async function settleFileOpen(opening: Promise<unknown>): Promise<void> {
  const outcome: Promise<FileOpenOutcome> = opening.then(
    () => ({ status: 'fulfilled' }),
    (reason: unknown) => ({ status: 'rejected', reason })
  )

  const awaitOutcome = async (): Promise<FileOpenOutcome> => {
    acknowledgePendingPresentation()
    const result = await Promise.race([
      outcome,
      new Promise<null>((resolve) => {
        setTimeout(resolve, 0)
      })
    ])
    return result ?? awaitOutcome()
  }

  const result = await awaitOutcome()
  if (result.status === 'rejected') throw result.reason
}

function makeHandle(
  name: string,
  isSameEntry: (other: FileSystemFileHandle) => Promise<boolean>
): FileSystemFileHandle {
  return { kind: 'file', name, isSameEntry } as FileSystemFileHandle
}

describe('file identity', () => {
  test('matches equivalent handles without using file names as identity', async () => {
    const stored = makeHandle('design.fig', async (other) => other.name === 'alias.fig')
    const alias = makeHandle('alias.fig', async () => false)
    const sameName = makeHandle('design.fig', async () => false)

    await expect(
      fileIdentitiesMatch({ handle: stored, path: null }, { handle: alias, path: null })
    ).resolves.toBe(true)
    await expect(
      fileIdentitiesMatch({ handle: stored, path: null }, { handle: sameName, path: null })
    ).resolves.toBe(false)
  })

  test('ignores an asynchronous handle match after the tab source changes', async () => {
    const comparison = Promise.withResolvers<boolean>()
    const started = Promise.withResolvers<undefined>()
    const storedHandle = makeHandle('stored.fig', async () => {
      started.resolve(undefined)
      return comparison.promise
    })
    const incomingHandle = makeHandle('incoming.fig', async () => false)
    let storedIdentity: DocumentSourceIdentity = { handle: storedHandle, path: null }
    const tab = { store: { getSourceIdentity: () => storedIdentity } }

    const finding = findTabByFileIdentity([tab], {
      handle: incomingHandle,
      path: null
    })
    await started.promise
    storedIdentity = { handle: storedHandle, path: '/other.fig' }
    comparison.resolve(true)

    await expect(finding).resolves.toBeNull()
  })

  test('finds a tab by path and ignores tabs without stable identity', async () => {
    const matchedIdentity = { handle: null, path: '/tmp/design.fig' }
    const matched = {
      store: { getSourceIdentity: () => matchedIdentity }
    }
    const unidentifiedIdentity = { handle: null, path: null }
    const unidentified = {
      store: { getSourceIdentity: () => unidentifiedIdentity }
    }

    await expect(
      findTabByFileIdentity([unidentified, matched], {
        handle: null,
        path: '/tmp/design.fig'
      })
    ).resolves.toBe(matched)
    await expect(
      findTabByFileIdentity([unidentified], { handle: null, path: null })
    ).resolves.toBeNull()
  })
})

describe('openFileInNewTab deduplication', () => {
  beforeEach(() => {
    setupGlobals()
    vi.spyOn(layoutModule, 'computeAllLayouts').mockReturnValue(undefined)
    vi.spyOn(figModule, 'readFigFile').mockResolvedValue(new SceneGraph())
    createTab()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    Reflect.deleteProperty(globalThis, 'window')
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'requestAnimationFrame')
    Reflect.deleteProperty(globalThis, 'cancelAnimationFrame')
  })

  test('canonicalizes browser URLs before using them as file identity', () => {
    expect(resolveBrowserFileURL('/design.fig#selection').href).toBe('http://localhost/design.fig')
  })

  test('reuses the existing New tab when navigating to the files workspace', () => {
    const initialCount = tabCount()
    const initialHomeCount = getTabsSnapshot().filter((tab) => tab.kind === 'home').length

    showNewTab()
    showNewTab()

    expect(tabCount()).toBe(initialCount + (initialHomeCount === 0 ? 1 : 0))
    expect(getTabsSnapshot().filter((tab) => tab.kind === 'home')).toHaveLength(1)
  })

  test('keeps one Home pinned first, which never closes', async () => {
    createTab()
    const home = createHomeTab()
    expect(createHomeTab().id).toBe(home.id)
    expect(getTabsSnapshot()[0]?.id).toBe(home.id)
    await closeTab(home.id)
    expect(getTabsSnapshot().filter((tab) => tab.kind === 'home')).toEqual([home])
  })

  test('cycles through the tabs both ways, wrapping between the last tab and Home', () => {
    createTab()
    const home = createHomeTab()
    const tabs = getTabsSnapshot()
    const last = expectDefined(tabs.at(-1), 'last tab')
    const second = expectDefined(tabs[1], 'tab after Home')
    switchTab(last.id)

    switchAdjacentTab(1)
    expect(getActiveStore()).toBe(home.store)
    switchAdjacentTab(1)
    expect(getActiveStore()).toBe(second.store)
    switchAdjacentTab(-1)
    switchAdjacentTab(-1)
    expect(getActiveStore()).toBe(last.store)
  })

  test('pins Home first, moving it there or adding it when the tabs have none', () => {
    const design = createTab()
    const home = createHomeTab()
    const ids = (tabs: readonly Tab[]) => tabs.map((tab) => tab.id)
    expect(ids(withHomePinned([design], () => home))).toEqual([home.id, design.id])
    const pinned = [home, design]
    expect(withHomePinned(pinned, () => createTab())).toBe(pinned)
    expect(ids(withHomePinned([design, home], () => createTab()))).toEqual([home.id, design.id])
  })

  test('Window navigation wraps through documents and leaves Home in either direction', () => {
    createTab()
    const home = createHomeTab()
    const documents = getTabsSnapshot().filter((tab) => tab.kind === 'document')
    const first = expectDefined(documents[0], 'first document')
    const last = expectDefined(documents.at(-1), 'last document')
    switchTab(last.id)
    switchAdjacentDocumentTab(1)
    expect(getActiveStore()).toBe(first.store)
    switchAdjacentDocumentTab(-1)
    expect(getActiveStore()).toBe(last.store)
    switchTab(home.id)
    switchAdjacentDocumentTab(1)
    expect(getActiveStore()).toBe(first.store)
    switchTab(home.id)
    switchAdjacentDocumentTab(-1)
    expect(getActiveStore()).toBe(last.store)
  })

  test('moves a document without changing its active store and stops at Home and row edges', () => {
    const first = createTab()
    const second = createTab()
    const home = createHomeTab()
    switchTab(second.id)
    const before = getTabsSnapshot()
    moveActiveTab(1)
    expect(getTabsSnapshot()).toEqual(before)
    moveActiveTab(-1)
    expect(getTabsSnapshot().slice(-2)).toEqual([second, first])
    expect(getActiveStore()).toBe(second.store)
    moveActiveTab(1)
    expect(getTabsSnapshot()).toEqual(before)
    switchTab(home.id)
    moveActiveTab(1)
    expect(getTabsSnapshot()).toEqual(before)
    const firstDocument = expectDefined(before[1], 'document beside Home')
    switchTab(firstDocument.id)
    moveActiveTab(-1)
    expect(getTabsSnapshot()).toEqual(before)
  })

  test('selects document positions independently of Home and ignores missing positions', () => {
    const last = createTab()
    const home = createHomeTab()
    const first = expectDefined(
      getTabsSnapshot().find((tab) => tab.kind === 'document'),
      'first document'
    )
    selectDocumentTab(0)
    expect(getActiveStore()).toBe(first.store)
    selectDocumentTab('last')
    expect(getActiveStore()).toBe(last.store)
    switchTab(home.id)
    selectDocumentTab(100_000)
    expect(getActiveStore()).toBe(home.store)
    selectDocumentTab(-1)
    expect(getActiveStore()).toBe(home.store)
  })

  test('a failed recovery restore closes its tab and keeps the snapshot', async () => {
    resetRecoveryStoreForTests(createMemoryRecoveryStore())
    await getRecoveryStore().write({
      id: 'broken',
      documentName: 'Broken',
      figBytes: new Uint8Array([1])
    })
    ;(figModule.readFigFile as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('read failed')
    )
    const home = createHomeTab()
    const count = tabCount()

    await expect(restoreRecoverySnapshot('broken')).rejects.toThrow('read failed')

    expect(tabCount()).toBe(count)
    expect(getActiveStore()).toBe(home.store)
    expect(await getRecoveryStore().read('broken')).not.toBeNull()
    resetRecoveryStoreForTests()
  })

  test('opens a file from Home in a tab of its own, leaving Home as it is', async () => {
    const home = createHomeTab()
    const count = tabCount()

    await settleFileOpen(
      openFileInNewTab(new File([], 'design.fig'), undefined, '/tmp/from-home.fig')
    )

    expect(tabCount()).toBe(count + 1)
    expect(getTabsSnapshot().at(-1)?.kind).toBe('document')
    expect(
      expectDefined(
        getTabsSnapshot().find((tab) => tab.id === home.id),
        'home'
      ).kind
    ).toBe('home')
  })

  test('closes the tab a file opened from Home got when it fails, leaving Home as it was', async () => {
    ;(figModule.readFigFile as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('read failed')
    )
    createTab()
    const home = createHomeTab()
    const count = tabCount()

    await expect(
      settleFileOpen(openFileInNewTab(new File([], 'broken.fig'), undefined, '/tmp/broken.fig'))
    ).rejects.toThrow('read failed')

    expect(tabCount()).toBe(count)
    const after = expectDefined(
      getTabsSnapshot().find((tab) => tab.id === home.id),
      'home tab'
    )
    expect([after.kind, after.store]).toEqual(['home', home.store])
    // Home was in front when the open began, so it is again, not the other design.
    expect(getActiveStore()).toBe(home.store)
  })

  test('activates the existing tab when the same path is opened again', async () => {
    const initialCount = tabCount()
    const file = new File([], 'design.fig')

    await settleFileOpen(openFileInNewTab(file, undefined, '/tmp/design.fig'))
    const openedStore = getActiveStore()
    await settleFileOpen(openFileInNewTab(file, undefined, '/tmp/design.fig'))

    expect(tabCount()).toBe(initialCount)
    expect(getActiveStore()).toBe(openedStore)
    expect(figModule.readFigFile).toHaveBeenCalledTimes(1)
  })

  test('opens native Pen bytes with the same source identity and no File readback', async () => {
    const path = '/tmp/Native Bytes.pen'
    const data = new TextEncoder().encode(
      JSON.stringify({
        version: '2.21',
        children: [{ id: 'rectangle', type: 'rectangle', name: 'Native rectangle' }]
      })
    )
    const previousWindow = window
    const readFile = vi.spyOn(File.prototype, 'arrayBuffer')
    await mockTauriIPC((command, args) => {
      if (command !== 'plugin:fs|read_file') throw new Error('Native watcher unavailable')
      expect(args).toMatchObject({ path })
      return data.buffer
    })

    const anchor = getActiveTabId()
    try {
      await settleFileOpen(openFileFromPath(path))
      const store = getActiveStore()
      expect(store.state.documentName).toBe('Native Bytes')
      expect(store.graph.getNode('rectangle')?.name).toBe('Native rectangle')
      expect(store.getSourceIdentity()).toEqual({ handle: null, path })
      expect(readFile).not.toHaveBeenCalled()
    } finally {
      if (getActiveTabId() !== anchor) await closeTab(getActiveTabId(), 'discard')
      await clearTauriMocks()
      globalThis.window = previousWindow
    }
  })

  test('shares one load between concurrent opens of the same path', async () => {
    const started = Promise.withResolvers<undefined>()
    const read = Promise.withResolvers<SceneGraph>()
    ;(figModule.readFigFile as ReturnType<typeof vi.fn>).mockImplementation(() => {
      started.resolve(undefined)
      return read.promise
    })
    const initialCount = tabCount()
    const file = new File([], 'concurrent.fig')
    const original = getActiveStore()
    const originalName = original.state.documentName

    const first = openFileInNewTab(file, undefined, '/tmp/concurrent.fig')
    await started.promise
    expect(original.state.documentName).toBe(originalName)
    expect(original.state.preparation?.subject).toBe(file.name)
    const second = openFileInNewTab(file, undefined, '/tmp/concurrent.fig')
    await Promise.resolve()

    expect(figModule.readFigFile).toHaveBeenCalledTimes(1)
    read.resolve(new SceneGraph())
    await Promise.all([settleFileOpen(first), settleFileOpen(second)])
    expect(tabCount()).toBe(initialCount)
  })

  test('allows different files to load concurrently', async () => {
    const reads = [Promise.withResolvers<SceneGraph>(), Promise.withResolvers<SceneGraph>()]
    const bothStarted = Promise.withResolvers<undefined>()
    let readIndex = 0
    ;(figModule.readFigFile as ReturnType<typeof vi.fn>).mockImplementation(() => {
      const read = reads[readIndex++]
      if (readIndex === 2) bothStarted.resolve(undefined)
      return read?.promise ?? Promise.resolve(new SceneGraph())
    })
    const initialCount = tabCount()

    const first = openFileInNewTab(new File([], 'first.fig'), undefined, '/tmp/first.fig')
    const second = openFileInNewTab(new File([], 'second.fig'), undefined, '/tmp/second.fig')
    await bothStarted.promise

    expect(figModule.readFigFile).toHaveBeenCalledTimes(2)
    reads[0].resolve(new SceneGraph())
    reads[1].resolve(new SceneGraph())
    await Promise.all([settleFileOpen(first), settleFileOpen(second)])
    expect(tabCount()).toBe(initialCount + 1)
  })

  test('removes a failed pending open so the file can be retried', async () => {
    ;(figModule.readFigFile as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new Error('read failed'))
      .mockResolvedValueOnce(new SceneGraph())

    const original = getActiveStore()
    const originalName = original.state.documentName
    const originalSource = original.getSourceIdentity()
    const originalTabCount = tabCount()
    await expect(
      settleFileOpen(openFileInNewTab(new File([], 'retry.fig'), undefined, '/tmp/retry.fig'))
    ).rejects.toThrow('read failed')
    expect(getActiveStore()).toBe(original)
    expect(original.state.documentName).toBe(originalName)
    expect(original.getSourceIdentity()).toEqual(originalSource)
    expect(tabCount()).toBe(originalTabCount)
    await expect(
      settleFileOpen(openFileInNewTab(new File([], 'retry.fig'), undefined, '/tmp/retry.fig'))
    ).resolves.toBeUndefined()

    expect(figModule.readFigFile).toHaveBeenCalledTimes(2)
    expect(getActiveStore()).toBe(original)
    expect(original.state.documentName).toBe('retry')
    expect(original.getSourceIdentity().path).toBe('/tmp/retry.fig')
    expect(tabCount()).toBe(originalTabCount)
  })

  test('keeps same-named files distinct without a path or handle', async () => {
    const initialCount = tabCount()
    const file = new File([], 'same-name.fig')

    await settleFileOpen(openFileInNewTab(file))
    await settleFileOpen(openFileInNewTab(file))

    expect(tabCount()).toBe(initialCount + 1)
    expect(figModule.readFigFile).toHaveBeenCalledTimes(2)
  })
})
