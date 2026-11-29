import { expect, test } from 'bun:test'

import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'
import { SceneGraph } from '@open-pencil/scene-graph'

import { collectPresentationSlides, presentationIndex } from '@/app/presentation/slides'

test('slides follow the Layers panel order, omitting hidden, nested and non-frame layers', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const first = graph.createNode('FRAME', page.id, {
    name: 'First created',
    width: 800,
    height: 600
  })
  graph.createNode('FRAME', first.id, { name: 'Nested' })
  graph.createNode('RECTANGLE', page.id, { name: 'Decoration' })
  graph.createNode('FRAME', page.id, { name: 'Hidden', visible: false })
  graph.createNode('FRAME', page.id, { name: 'Internal', internalOnly: true })
  const last = graph.createNode('FRAME', page.id, { name: 'Top layer', width: 3840, height: 2160 })
  const childIds = [...page.childIds]

  expect(collectPresentationSlides(graph, page.id)).toEqual([
    { id: last.id, name: 'Top layer', scale: 0.5 },
    { id: first.id, name: 'First created', scale: 2 }
  ])
  expect(page.childIds).toEqual(childIds)
  expect(collectPresentationSlides(graph, graph.addPage('Empty').id)).toEqual([])
})

test('Pen documents keep frame order in Slides after native or Pen save and reopen', async () => {
  const io = new IORegistry(BUILTIN_IO_FORMATS)
  const encoder = new TextEncoder()
  const frame = (id: string, x: number) => ({
    type: 'frame',
    id,
    name: id,
    x,
    width: 80,
    height: 60,
    layout: 'none'
  })
  const red = {
    ...frame('Red', 0),
    children: [frame('Nested', 0)]
  }
  const blue = frame('Blue', 100)
  const green = frame('Green', 200)
  const hidden = { ...frame('Hidden', 300), enabled: false }
  const slideNames = (graph: SceneGraph) =>
    collectPresentationSlides(graph, graph.getPages()[0].id).map(({ name }) => name)

  const openPen = (children: object[]) =>
    io.readDocument({
      name: 'deck.pen',
      data: encoder.encode(JSON.stringify({ version: '2.22', children }))
    })

  const { graph } = await openPen([green, red, blue, hidden])
  const page = graph.getPages()[0]
  const expectedStack = ['Green', 'Red', 'Blue', 'Hidden']
  expect(graph.getChildren(page.id).map(({ name }) => name)).toEqual(expectedStack)
  expect(slideNames(graph)).toEqual(['Green', 'Red', 'Blue'])
  expect(graph.getChildren(page.id).map(({ name }) => name)).toEqual(expectedStack)

  for (const format of ['brut', 'pen']) {
    const { data } = await io.writeDocument(format, graph)
    if (typeof data !== 'string') throw new Error('Expected a serialized document')
    const reopened = await io.readDocument({
      name: `deck.${format}`,
      data: encoder.encode(data)
    })
    expect(slideNames(reopened.graph)).toEqual(['Green', 'Red', 'Blue'])
  }

  const authored = await openPen([
    { ...green, metadata: { type: 'brutal:slide-order', order: 1 } },
    red,
    { ...blue, metadata: { type: 'brutal:slide-order', order: 0 } },
    hidden
  ])
  expect(slideNames(authored.graph)).toEqual(['Blue', 'Green', 'Red'])
})

test('navigation remains at the first and final slide', () => {
  expect(presentationIndex(-1, 3)).toBe(0)
  expect(presentationIndex(3, 3)).toBe(2)
  expect(presentationIndex(1, 3)).toBe(1)
  expect(presentationIndex(1, 0)).toBe(0)
})
