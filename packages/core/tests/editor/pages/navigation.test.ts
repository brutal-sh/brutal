import { describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'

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

  test('reorders visible pages around an internal canvas and guards page deletion', () => {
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
    editor.deletePage(shape.id)
    editor.deletePage(internal.id)
    expect(graph.getNode(shape.id)).toBe(shape)
    expect(graph.getNode(internal.id)).toBe(internal)
  })
})
