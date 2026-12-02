import { expect, test } from 'bun:test'

import { toUint8Array } from 'js-base64'

import { createEditor } from '@open-pencil/core'
import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { SceneGraph } from '@open-pencil/scene-graph'

import { importCanvasFile } from '@/app/shell/menu/actions/import'

const point = { x: 200, y: 100 }
const svg = () =>
  new File(
    ['<svg width="40" height="20"><rect width="40" height="20" fill="red"/></svg>'],
    'mark.svg',
    { type: 'image/svg+xml' }
  )

async function multiPageFig() {
  const source = new SceneGraph()
  const cover = source.getPages()[0]
  source.updateNode(cover.id, { name: 'Cover' })
  const detail = source.addPage('Detail')
  const component = source.createNode('COMPONENT', cover.id, {
    name: 'Cover component',
    width: 80,
    height: 40
  })
  source.createNode('RECTANGLE', component.id, {
    name: 'Component child',
    width: 20,
    height: 15
  })
  const instance = source.createInstance(component.id, detail.id, {
    name: 'Detail instance'
  })
  if (!instance) throw new Error('Missing component instance in the fixture')
  const image = toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nqZkAAAAASUVORK5CYII='
  )
  const imageHash = 'a21b6703fdf382e854c2ce8d773dacfa7314eb6a'
  source.images.set(imageHash, image)
  source.createNode('RECTANGLE', detail.id, {
    name: 'Detail image',
    width: 32,
    height: 24,
    fills: [
      {
        type: 'IMAGE',
        imageHash,
        imageScaleMode: 'FILL',
        color: { r: 0, g: 0, b: 0, a: 1 },
        opacity: 1,
        visible: true
      }
    ]
  })
  const group = source.createNode('FRAME', detail.id, {
    name: 'Detail group',
    width: 80,
    height: 40
  })
  const localComponent = source.createNode('COMPONENT', group.id, {
    name: 'Detail component',
    width: 40,
    height: 20
  })
  const localInstance = source.createInstance(localComponent.id, detail.id, {
    name: 'Detail local instance'
  })
  if (!localInstance) throw new Error('Missing local component instance in the fixture')
  const file = new File([new Uint8Array(await exportFigFile(source))], 'multi.fig')
  return { file, image }
}

test('menu import inserts SVG into the current design and supports undo/redo', async () => {
  const editor = createEditor()
  const page = editor.state.currentPageId
  await importCanvasFile(editor, svg(), point, () => true)
  expect(editor.state.currentPageId).toBe(page)
  expect(editor.graph.getChildren(page)).toHaveLength(1)
  expect(editor.graph.getChildren(page)[0].name).toBe('mark')
  editor.undoAction()
  expect(editor.graph.getChildren(page)).toHaveLength(0)
  editor.redoAction()
  expect(editor.graph.getChildren(page)).toHaveLength(1)
})

test('menu import rejects a changed destination, read-only design and unsupported file', async () => {
  const editor = createEditor()
  await expect(importCanvasFile(editor, svg(), point, () => false)).rejects.toThrow(
    'destination changed'
  )
  editor.state.readOnly = true
  await expect(importCanvasFile(editor, svg(), point, () => true)).rejects.toThrow(
    'editable design'
  )
  editor.state.readOnly = false
  await expect(
    importCanvasFile(editor, new File(['text'], 'notes.txt'), point, () => true)
  ).rejects.toThrow('supported image')
  expect(editor.undo.canUndo).toBe(false)
})

test('menu import reads a real Figma archive, inserts its layers, and undoes without replacing the design', async () => {
  const source = new SceneGraph()
  source.createNode('RECTANGLE', source.getPages()[0].id, {
    name: 'Imported shape',
    width: 40,
    height: 20
  })
  const file = new File([new Uint8Array(await exportFigFile(source))], 'source.fig')
  const editor = createEditor()
  const page = editor.state.currentPageId
  editor.graph.createNode('RECTANGLE', page, { name: 'Keep this shape' })
  await importCanvasFile(editor, file, point, () => true)
  expect(editor.graph.getChildren(page).map((node) => node.name)).toEqual([
    'Keep this shape',
    'Imported shape'
  ])
  editor.undoAction()
  expect(editor.graph.getChildren(page).map((node) => node.name)).toEqual(['Keep this shape'])
  editor.redoAction()
  expect(editor.graph.getChildren(page)).toHaveLength(2)
})

test('multi-page Figma import inserts only the chosen page with an editable frame and image', async () => {
  const { file, image } = await multiPageFig()
  const editor = createEditor()
  const page = editor.state.currentPageId
  const base = editor.graph.createNode('RECTANGLE', page, { name: 'Keep this shape' })
  editor.select([base.id])
  await importCanvasFile(
    editor,
    file,
    point,
    () => true,
    async (pages) => {
      expect(pages.map(({ name }) => name)).toEqual(['Cover', 'Detail'])
      expect(editor.graph.getChildren(page).map(({ id }) => id)).toEqual([base.id])
      return pages.find(({ name }) => name === 'Detail')?.id ?? null
    }
  )
  const children = editor.graph.getChildren(page)
  expect(children.map(({ name }) => name)).toEqual([
    'Keep this shape',
    'Detail instance',
    'Detail image',
    'Detail group',
    'Detail local instance'
  ])
  expect(editor.graph.getPages()).toHaveLength(1)
  const importedFrame = children[1]
  expect(importedFrame.type).toBe('FRAME')
  expect(editor.graph.getChildren(importedFrame.id)).toMatchObject([
    { name: 'Component child', componentId: null }
  ])
  const importedImageHash = children[2].fills[0].imageHash
  expect(editor.graph.images.get(importedImageHash ?? '')).toEqual(image)
  expect(children[4].type).toBe('INSTANCE')
  expect(children[4].componentId).toBe(editor.graph.getChildren(children[3].id)[0].id)
  editor.undoAction()
  expect(editor.graph.getChildren(page).map(({ id }) => id)).toEqual([base.id])
  expect(editor.state.selectedIds).toEqual(new Set([base.id]))
  editor.redoAction()
  expect(editor.graph.getChildren(page).map(({ name }) => name)).toEqual(
    children.map(({ name }) => name)
  )
})

test('canceling Figma page selection keeps the existing layer, selection and undo history', async () => {
  const { file } = await multiPageFig()
  const editor = createEditor()
  const page = editor.state.currentPageId
  const base = editor.graph.createNode('RECTANGLE', page, { name: 'Keep this shape' })
  editor.select([base.id])
  await importCanvasFile(
    editor,
    file,
    point,
    () => true,
    async () => null
  )
  expect(editor.undo.canUndo).toBe(false)
  expect(editor.graph.getChildren(page).map(({ id }) => id)).toEqual([base.id])
  expect(editor.state.selectedIds).toEqual(new Set([base.id]))
})

test('Figma page selection refuses a destination that changes while the chooser is open', async () => {
  const { file } = await multiPageFig()
  const editor = createEditor()
  const originalPage = editor.state.currentPageId
  const otherPage = editor.graph.addPage('Other destination')
  await expect(
    importCanvasFile(
      editor,
      file,
      point,
      () => true,
      async (pages) => {
        await editor.switchPage(otherPage.id)
        return pages.find(({ name }) => name === 'Detail')?.id ?? null
      }
    )
  ).rejects.toThrow('destination changed')
  expect(editor.graph.getChildren(originalPage)).toHaveLength(0)
  expect(editor.graph.getChildren(otherPage.id)).toHaveLength(0)
  expect(editor.undo.canUndo).toBe(false)
})

test('empty SVG content reports an import failure instead of claiming success', async () => {
  const editor = createEditor()
  const file = new File(['not SVG'], 'broken.svg', { type: 'image/svg+xml' })
  await expect(importCanvasFile(editor, file, point, () => true)).rejects.toThrow()
  expect(editor.undo.canUndo).toBe(false)
})

test.each(['page', 'graph', 'read-only', 'active document'] as const)(
  'delayed SVG import refuses a changed %s before mutating either design',
  async (change) => {
    const editor = createEditor()
    const originalGraph = editor.graph
    const originalPage = editor.state.currentPageId
    const otherPage = originalGraph.createNode('CANVAS', originalGraph.rootId)
    const file = svg()
    const markup = await file.text()
    const delayed = Promise.withResolvers<string>()
    file.text = () => delayed.promise
    let current = true
    const pending = importCanvasFile(editor, file, point, () => current)
    if (change === 'page') await editor.switchPage(otherPage.id)
    if (change === 'graph') editor.replaceGraph(new SceneGraph())
    if (change === 'read-only') editor.setReadOnly(true)
    if (change === 'active document') current = false
    delayed.resolve(markup)
    await expect(pending).rejects.toThrow('destination changed')
    expect(originalGraph.getChildren(originalPage)).toHaveLength(0)
    expect(originalGraph.getChildren(otherPage.id)).toHaveLength(0)
    expect(editor.graph.getChildren(editor.state.currentPageId)).toHaveLength(0)
    expect(editor.undo.canUndo).toBe(false)
    expect(editor.state.selectedIds.size).toBe(0)
  }
)
