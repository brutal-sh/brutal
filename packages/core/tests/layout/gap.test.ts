import { expect, test } from 'bun:test'

import { IORegistry, penFormat } from '@open-pencil/core/io'
import { writePenDocument, type PenDocument } from '@open-pencil/pen'
import { SceneGraph } from '@open-pencil/scene-graph'
import { OPEN_PENCIL_PLUGIN_DATA, withPluginData } from '@open-pencil/scene-graph/plugin-data'

import { computeLayout } from '#core/layout'

test('Pen Space Between keeps its minimum gap through Hug, Save, and Fixed resizing', async () => {
  const io = new IORegistry([penFormat])
  const read = (document: PenDocument) =>
    io.readDocument({
      name: 'spaced-row.pen',
      data: new TextEncoder().encode(JSON.stringify(document))
    })
  const source = {
    version: '2.25',
    children: [
      {
        type: 'frame',
        id: 'row',
        layout: 'horizontal',
        width: 'fit_content',
        height: 24,
        gap: 20,
        justifyContent: 'space_between',
        children: [
          { type: 'rectangle', id: 'first', width: 10, height: 10 },
          { type: 'rectangle', id: 'second', width: 10, height: 10 }
        ]
      }
    ]
  } satisfies PenDocument
  const { graph } = await read(source)
  expect(graph.getNode('row')?.width).toBe(40)
  expect(graph.getNode('second')?.x).toBe(30)

  const saved = writePenDocument(graph)
  expect(saved.children[0]).toMatchObject({
    width: 'fit_content(40)',
    gap: 20,
    justifyContent: 'space_between'
  })
  const { graph: reopened } = await read(saved)
  expect(reopened.getNode('row')?.width).toBe(40)
  expect(reopened.getNode('second')?.x).toBe(30)

  reopened.updateNode('row', { width: 200, primaryAxisSizing: 'FIXED' })
  computeLayout(reopened, 'row')
  expect(reopened.getNode('second')?.x).toBe(190)
  reopened.updateNode('row', { width: 25 })
  computeLayout(reopened, 'row')
  expect(reopened.getNode('second')?.x).toBe(30)
})

test.each(['VERTICAL', 'HORIZONTAL'] as const)(
  'Pen Space Around replaces the retained main-axis gap in a %s frame',
  (layoutMode) => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    if (!page) throw new Error('Layout page unavailable')
    const vertical = layoutMode === 'VERTICAL'
    const frame = graph.createNode('FRAME', page.id, {
      layoutMode,
      width: vertical ? 160 : 100,
      height: vertical ? 100 : 160,
      itemSpacing: 12.5,
      paddingTop: 12,
      paddingRight: 12,
      paddingBottom: 12,
      paddingLeft: 12,
      pluginData: withPluginData([], OPEN_PENCIL_PLUGIN_DATA.mainAxisDistribution, 'SPACE_AROUND')
    })
    const children = [0, 1].map(() =>
      graph.createNode('RECTANGLE', frame.id, {
        width: vertical ? 40 : 20,
        height: vertical ? 20 : 40
      })
    )
    computeLayout(graph, frame.id)
    // Actual Pen 1.2.21: a 160×100 column, padding12/gap12.5, has child Y21 and Y59.
    expect(children.map((n) => (vertical ? [n.x, n.y] : [n.y, n.x]))).toEqual([
      [12, 21],
      [12, 59]
    ])
    expect(frame.itemSpacing).toBe(12.5)
  }
)
