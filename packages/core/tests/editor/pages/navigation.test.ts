import { describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { SceneGraph } from '@open-pencil/scene-graph'

const VIEWPORT = { width: 800, height: 600 }

// Figma's Page Down and Page Up.
describe('page navigation', () => {
  test('moves to the next and previous page and stops at the ends', async () => {
    const editor = createEditor({ getViewportSize: () => VIEWPORT })
    const first = editor.state.currentPageId
    const second = editor.graph.addPage('Second').id

    await editor.switchToPreviousPage()
    expect(editor.state.currentPageId).toBe(first)

    await editor.switchToNextPage()
    expect(editor.state.currentPageId).toBe(second)

    await editor.switchToNextPage()
    expect(editor.state.currentPageId).toBe(second)

    await editor.switchToPreviousPage()
    expect(editor.state.currentPageId).toBe(first)
  })

  test('duplicates a page as an independent subtree and restores its identity on redo', async () => {
    const editor = createEditor({ getViewportSize: () => VIEWPORT })
    const graph = editor.graph
    const sourceId = editor.state.currentPageId
    const card = graph.createNode('RECTANGLE', sourceId, { x: 86, width: 130 })
    const other = graph.createNode('RECTANGLE', sourceId, { x: 250 })
    const connector = graph.createNode('CONNECTOR', sourceId, {
      connectorStart: { nodeId: card.id, magnet: 'NONE', position: { x: 0, y: 0 } },
      connectorEnd: { nodeId: other.id, magnet: 'NONE', position: { x: 0, y: 0 } }
    })
    const later = graph.addPage('Later')
    const copyId = await editor.duplicatePage(sourceId)
    if (!copyId) throw new Error('Expected a duplicate page')
    const [copiedCard, copiedOther, copiedConnector] = graph.getChildren(copyId)
    expect(graph.getPages().map(({ id }) => id)).toEqual([sourceId, copyId, later.id])
    expect(graph.getNode(copyId)?.name).toBe('Page 1 copy')
    expect(editor.state.currentPageId).toBe(copyId)
    expect(copiedCard).toMatchObject({ x: 86, width: 130 })
    expect(copiedCard.id).not.toBe(card.id)
    expect(copiedConnector.connectorStart?.nodeId).toBe(copiedCard.id)
    expect(copiedConnector.connectorEnd?.nodeId).toBe(copiedOther.id)
    expect(connector.connectorStart?.nodeId).toBe(card.id)

    const restoredSource = new Promise<void>((resolve) => {
      const unsubscribe = editor.onEditorEvent('page:changed', () => {
        unsubscribe()
        resolve()
      })
    })
    expect(editor.undo.undo()).toBe('Duplicate page')
    await restoredSource
    expect(editor.state.currentPageId).toBe(sourceId)
    expect(graph.getNode(copyId)).toBeUndefined()
    expect(editor.undo.redo()).toBe('Duplicate page')
    expect(graph.getChildren(copyId).map(({ id }) => id)).toEqual([
      copiedCard.id,
      copiedOther.id,
      copiedConnector.id
    ])
  })

  test('restores a deleted current page and its camera, then moves away on redo', async () => {
    const editor = createEditor({ getViewportSize: () => VIEWPORT })
    const graph = editor.graph
    const first = editor.state.currentPageId
    const target = graph.addPage('To remove')
    const later = graph.addPage('Later')
    const shape = graph.createNode('RECTANGLE', target.id, { x: 42, width: 120 })
    const connector = graph.createNode('CONNECTOR', target.id, {
      connectorStart: { nodeId: shape.id, magnet: 'NONE', position: { x: 0, y: 0 } }
    })
    await editor.switchPage(target.id)
    editor.setZoomAroundPoint(2, 200, 150)
    const { panX, panY, zoom } = editor.state

    expect(await editor.deletePage(target.id)).toBe(true)
    expect(editor.state.currentPageId).toBe(later.id)
    expect(graph.getNode(shape.id)).toBeUndefined()
    expect(editor.undo.undo()).toBe('Delete page')
    expect(editor.state).toMatchObject({ currentPageId: target.id, panX, panY, zoom })
    expect(graph.getPages().map(({ id }) => id)).toEqual([first, target.id, later.id])
    expect(graph.getNode(shape.id)).toMatchObject({ x: 42, width: 120, parentId: target.id })
    expect(graph.getNode(connector.id)?.connectorStart?.nodeId).toBe(shape.id)
    expect(editor.undo.redo()).toBe('Delete page')
    expect(graph.getNode(target.id)).toBeUndefined()
    expect(editor.state.currentPageId).toBe(later.id)

    await editor.switchPage(first)
    graph.insertChildAt(later.id, graph.rootId, 0)
    expect(editor.undo.undo()).toBe('Delete page')
    expect(editor.state.currentPageId).toBe(first)
    expect(
      graph
        .getPages()
        .filter(({ id }) => id !== target.id)
        .map(({ id }) => id)
    ).toEqual([later.id, first])
  })

  test('restores the layers of an unopened .fig page without leaving the current page', async () => {
    const source = new SceneGraph()
    const target = source.addPage('Unopened')
    const shape = source.createNode('RECTANGLE', target.id, {
      name: 'Deferred rectangle',
      width: 156,
      height: 85
    })
    let recoveryLayerIds: Array<[string, string]> = []
    const bytes = await exportFigFile(source, {
      onRecoveryLayerIds: (ids) => {
        recoveryLayerIds = ids
      }
    })
    const graph = await parseFigFile(Uint8Array.from(bytes).buffer, {
      populate: 'first-page',
      recoveryLayerIds
    })
    const editor = createEditor({ graph, getViewportSize: () => VIEWPORT })
    const first = editor.state.currentPageId
    expect(graph.getChildren(target.id)).toHaveLength(0)

    expect(await editor.deletePage(target.id)).toBe(true)
    expect(await editor.deletePage(first)).toBe(false)
    expect(editor.state.currentPageId).toBe(first)
    expect(editor.undo.undo()).toBe('Delete page')
    expect(editor.state.currentPageId).toBe(first)
    expect(graph.getChildren(target.id)).toEqual([
      expect.objectContaining({ id: shape.id, name: 'Deferred rectangle', width: 156, height: 85 })
    ])
    const saved = await exportFigFile(graph, {
      onRecoveryLayerIds: (ids) => {
        recoveryLayerIds = ids
      }
    })
    const reopened = await parseFigFile(Uint8Array.from(saved).buffer, { recoveryLayerIds })
    expect(reopened.getNode(shape.id)).toMatchObject({ width: 156, parentId: target.id })
  })

  test('reorders visible pages around an internal canvas and guards page deletion', async () => {
    const editor = createEditor({ getViewportSize: () => VIEWPORT })
    const graph = editor.graph
    const first = editor.state.currentPageId
    const second = graph.addPage('Second').id
    const internal = graph.createNode('CANVAS', graph.rootId, { internalOnly: true })
    graph.insertChildAt(internal.id, graph.rootId, 0)
    const shape = graph.createNode('RECTANGLE', first)

    editor.movePage(first, 1)
    expect(graph.getPages(true).map(({ id }) => id)).toEqual([internal.id, second, first])
    expect(editor.undo.undo()).toBe('Reorder pages')
    expect(graph.getPages(true).map(({ id }) => id)).toEqual([internal.id, first, second])
    expect(await editor.deletePage(shape.id)).toBe(false)
    expect(await editor.deletePage(internal.id)).toBe(false)
    expect(graph.getNode(shape.id)).toBe(shape)
    expect(graph.getNode(internal.id)).toBe(internal)
  })
})
