import { expect, test } from 'bun:test'

import { shallowReactive } from 'vue'

import { createDefaultEditorState, createEditor } from '@open-pencil/core'
import { SceneGraph } from '@open-pencil/scene-graph'

import { isPageDivider } from '#vue/primitives/PageList/divider'
import { usePageListRows } from '#vue/primitives/PageList/pages'

// Based on the regression tests from https://github.com/open-pencil/open-pencil/pull/2530.
function makeGraph() {
  let nextId = 0
  return new SceneGraph(() => `page-list-${++nextId}`)
}

function makeEditor() {
  const graph = makeGraph()
  return createEditor({
    graph,
    state: shallowReactive(createDefaultEditorState(graph.getPages()[0].id))
  })
}

test('editing and selecting layers leaves existing page rows stable', () => {
  const editor = makeEditor()
  try {
    const pages = usePageListRows(editor)
    const pageId = editor.state.currentPageId
    const rectangle = editor.graph.createNode('RECTANGLE', pageId, { name: 'Box' })
    const before = pages.value
    editor.updateNodeWithUndo(rectangle.id, { x: 40 }, 'Move')
    editor.graph.createNode('RECTANGLE', pageId, { name: 'Another' })
    editor.select([rectangle.id])
    expect(pages.value).toBe(before)
  } finally {
    editor.dispose()
  }
})

test('page rows follow add, rename, reorder, divider changes and delete', async () => {
  const editor = makeEditor()
  try {
    const pages = usePageListRows(editor)
    const names = () => pages.value.map((page) => page.name)
    const addedId = editor.addPage('Second')
    expect(names()).toEqual(['Page 1', 'Second'])

    editor.renamePage(addedId, '---')
    expect(names()).toEqual(['Page 1', '---'])
    editor.movePage(addedId, 0)
    expect(names()).toEqual(['---', 'Page 1'])
    expect(isPageDivider(pages.value[0])).toBe(true)

    const before = pages.value
    const rect = editor.graph.createNode('RECTANGLE', addedId)
    expect(pages.value).not.toBe(before)
    expect(isPageDivider(pages.value[0])).toBe(false)
    editor.graph.deleteNode(rect.id)
    expect(isPageDivider(pages.value[0])).toBe(true)
    expect(await editor.deletePage(addedId)).toBe(true)
    expect(names()).toEqual(['Page 1'])
  } finally {
    editor.dispose()
  }
})

test('replacing a graph refreshes page objects even when row contents match', () => {
  const editor = makeEditor()
  try {
    const pages = usePageListRows(editor)
    const before = pages.value[0]
    const replacement = makeGraph()
    const page = replacement.getPages()[0]
    expect(page.id).toBe(before.id)
    expect(page.name).toBe(before.name)

    editor.replaceGraph(replacement)
    expect(pages.value[0]).toBe(page)
  } finally {
    editor.dispose()
  }
})
