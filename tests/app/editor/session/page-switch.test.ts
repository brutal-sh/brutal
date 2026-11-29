import 'fake-indexeddb/auto'
import { expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'

import { createEditorStore } from '@/app/editor/session/create'
import { showImportedGraph } from '@/app/tabs/open/imported'

test('a page switch overtaken by another resolves instead of rejecting', async () => {
  const store = createEditorStore()
  // Stand in for the canvas, which acknowledges each scene it presents.
  store.onPreparationEvent('preparation:updated', (preparation) => {
    if (preparation.phase === 'preparing-render')
      store.preparationController.acknowledgePresentation(store.state.sceneVersion)
  })
  const b = store.graph.addPage('B').id
  const c = store.graph.addPage('C').id

  const first = store.switchPage(b)
  const second = store.switchPage(c)

  await expect(first).resolves.toBeUndefined()
  await second
  expect(store.state.currentPageId).toBe(c)
})

test('an imported page is fitted to the canvas before its first presentation', async () => {
  const store = createEditorStore()
  const imported = new SceneGraph()
  const page = imported.getPages()[0]
  imported.createNode('RECTANGLE', page.id, {
    x: 10_000,
    y: 20_000,
    width: 4_000,
    height: 2_000
  })
  store.setViewportSize(1_000, 600)
  const load = store.preparationController.begin({ kind: 'document-open' })
  const presentations: Array<{ x: number; y: number; zoom: number }> = []
  const stop = store.onPreparationEvent('preparation:updated', (preparation) => {
    if (preparation.phase !== 'preparing-render') return
    presentations.push({ ...store.screenToCanvas(500, 300), zoom: store.state.zoom })
    store.preparationController.acknowledgePresentation(store.state.sceneVersion)
  })
  try {
    await showImportedGraph(store, imported, undefined, load)
    expect(presentations).toEqual([{ x: 12_000, y: 21_000, zoom: expect.closeTo(0.24, 2) }])
  } finally {
    stop()
    load.cancel()
    store.dispose()
  }
})
