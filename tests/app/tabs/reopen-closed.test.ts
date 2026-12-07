import 'fake-indexeddb/auto'
import { expect, test } from 'bun:test'

import { watch } from 'vue'

import { answerClosePrompt, closePrompt } from '@/app/document/close/prompt'
import { openFileFromPath, reopenClosedTab } from '@/app/shell/menu/files'
import {
  closeTab,
  createHomeTab,
  getActiveStore,
  getActiveTabId,
  getTabsSnapshot
} from '@/app/tabs'
import { removeTab, tabsRef } from '@/app/tabs/lifecycle'

import { clearTauriMocks, mockTauriIPC } from '#tests/helpers/tauri/mocks'

test('reopens the saved local document on its last page and viewport after a real close', async () => {
  const path = '/tmp/Closed Tab QA.pen'
  const otherPath = '/tmp/Closed Tab QA Sibling.pen'
  const original = new TextEncoder().encode(
    JSON.stringify({
      version: '2.26',
      children: [
        { id: 'page', type: 'page', name: 'Page 1' },
        {
          id: 'detail',
          type: 'page',
          name: 'Detail',
          children: [
            { id: 'marker', type: 'rectangle', name: 'Saved marker', width: 120, height: 84 }
          ]
        }
      ]
    })
  )
  const reads: string[] = []
  let siblingFailure: Error | undefined
  let pickerCancelled = 0
  await mockTauriIPC((command, args) => {
    if (command === 'plugin:dialog|open') {
      pickerCancelled += 1
      return null
    }
    if (command !== 'plugin:fs|read_file') throw new Error('No test filesystem watcher')
    const requestedPath = Reflect.get(args ?? {}, 'path')
    if (requestedPath !== path && requestedPath !== otherPath)
      throw new Error('Unexpected document path')
    reads.push(requestedPath)
    if (requestedPath === otherPath && siblingFailure) throw siblingFailure
    return original.buffer
  })

  const previousFrame = globalThis.requestAnimationFrame
  const previousCancel = globalThis.cancelAnimationFrame
  globalThis.requestAnimationFrame = (callback) => {
    queueMicrotask(() => callback(0))
    return 0
  }
  globalThis.cancelAnimationFrame = () => undefined

  createHomeTab()
  const existing = new Set(getTabsSnapshot())
  // Acknowledge the scene as the canvas does after the preparation reaches first paint.
  const stop = watch(
    () => tabsRef.value.map(({ store }) => store.state.preparation?.phase),
    () => {
      for (const { store } of getTabsSnapshot()) {
        if (store.state.preparation?.phase === 'preparing-render') {
          store.preparationController.acknowledgePresentation(store.state.sceneVersion)
        }
      }
    },
    { flush: 'sync' }
  )
  try {
    await openFileFromPath(path)
    const tabId = getActiveTabId()
    const originalStore = getActiveStore()
    await originalStore.switchPage('detail')
    originalStore.setZoomAroundPoint(1.75, 0, 0)
    originalStore.pan(85, -22)
    originalStore.createShape('RECTANGLE', 80, 90, 20, 20)

    const prompt = new Promise<void>((resolve) => {
      const stopPrompt = watch(closePrompt, (close) => {
        if (!close) return
        stopPrompt()
        answerClosePrompt('cancel')
        resolve()
      })
    })
    await Promise.all([closeTab(tabId), prompt])
    await reopenClosedTab()
    expect(getActiveTabId()).toBe(tabId)
    expect(getActiveStore().hasUnsavedChanges()).toBe(true)
    expect(reads).toEqual([path])

    await closeTab(tabId, 'discard')
    expect(getTabsSnapshot().some(({ id }) => id === tabId)).toBe(false)
    await reopenClosedTab()

    const restored = getActiveStore()
    expect(restored).not.toBe(originalStore)
    expect(restored.getDocumentFilePath()).toBe(path)
    expect(restored.state).toMatchObject({
      currentPageId: 'detail',
      zoom: 1.75,
      panX: 85,
      panY: -22
    })
    expect(restored.graph.getChildren('detail').map(({ name }) => name)).toEqual(['Saved marker'])
    expect(restored.hasUnsavedChanges()).toBe(false)
    await reopenClosedTab()
    expect(getActiveStore()).toBe(restored)
    expect(reads).toEqual([path, path])

    await closeTab(getActiveTabId())
    await openFileFromPath(otherPath)
    await closeTab(getActiveTabId())
    await openFileFromPath(otherPath)
    const manualTab = getActiveStore()
    await reopenClosedTab()

    expect(getActiveStore().getDocumentFilePath()).toBe(path)
    expect(getActiveStore().state).toMatchObject({
      currentPageId: 'detail',
      zoom: 1.75,
      panX: 85,
      panY: -22
    })
    expect(getTabsSnapshot().some(({ store }) => store === manualTab)).toBe(true)
    expect(reads).toEqual([path, path, otherPath, otherPath, path])

    await closeTab(getActiveTabId())
    const manualTabId = getTabsSnapshot().find(({ store }) => store === manualTab)?.id
    if (!manualTabId) throw new Error('Missing open sibling')
    manualTab.setZoomAroundPoint(1.25, 0, 0)
    await closeTab(manualTabId)
    const home = getActiveTabId()
    const beforeCancel = reads.length
    siblingFailure = new Error(`forbidden path: ${otherPath}`)
    await reopenClosedTab()
    expect(pickerCancelled).toBe(1)
    expect(getActiveTabId()).toBe(home)
    expect(reads.slice(beforeCancel)).toEqual([otherPath])

    const beforeMissing = reads.length
    siblingFailure = new Error('No such file or directory (os error 2)')
    await reopenClosedTab()
    expect(reads.slice(beforeMissing)).toEqual([otherPath, path])
    expect(getActiveStore().getDocumentFilePath()).toBe(path)
    expect(getActiveStore().state).toMatchObject({
      currentPageId: 'detail',
      zoom: 1.75,
      panX: 85,
      panY: -22
    })

    siblingFailure = undefined
    await reopenClosedTab()
    expect(reads.at(-1)).toBe(otherPath)
    expect(getActiveStore().getDocumentFilePath()).toBe(otherPath)
    expect(getActiveStore().state.zoom).toBe(1.25)
  } finally {
    stop()
    for (const tab of getTabsSnapshot()) {
      if (!existing.has(tab)) removeTab(tab)
    }
    globalThis.requestAnimationFrame = previousFrame
    globalThis.cancelAnimationFrame = previousCancel
    await clearTauriMocks()
  }
})
