import { expect, test } from 'bun:test'

import {
  parsePenFile,
  parsePenDocument,
  writePenFile,
  writePenDocument,
  PenExportError
} from '@open-pencil/pen'
import { type SceneNode } from '@open-pencil/scene-graph'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  OPEN_PENCIL_PLUGIN_ID,
  readPluginData,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'

import { ordinary } from '../helpers/document'

test('preserves a foreign browser picker ID when opening and saving a Pen document', () => {
  const metadata = {
    type: 'dom-import',
    sourceUrl: 'file:///design/button.html',
    tag: 'button',
    pencilPickId: 'vendor-id',
    htmlId: 'qa-save',
    qaAction: 'save'
  }
  const button = { type: 'frame', id: 'button', width: 60, height: 42, metadata }
  const graph = parsePenFile(
    JSON.stringify({
      version: '2.26',
      children: [{ type: 'page', id: 'page', children: [button] }]
    })
  )
  expect(writePenDocument(graph).children[0]?.children?.[0]?.metadata).toEqual(metadata)
})

test.each([undefined, 3])('retains the source and text of an imported browser group', (order) => {
  const { graph, node } = ordinary('FRAME')
  const source = {
    pluginId: 'open-pen-browser',
    key: 'source',
    value: JSON.stringify({
      url: 'http://127.0.0.1:62831/relay.html',
      viewportWidth: 420,
      viewportHeight: 278,
      layout: 'fixed'
    })
  }
  const { browserTextRendering, penSchemaVersion, slideOrder } = OPEN_PENCIL_PLUGIN_DATA
  const text = graph.createNode('TEXT', node.id, {
    text: 'Relay ready',
    textAutoResize: 'WIDTH_AND_HEIGHT',
    maxLines: 1,
    pluginData: withPluginData([], browserTextRendering, 'paragraph')
  })
  graph.updateNode(node.id, { pluginData: withPluginData([source], slideOrder, order) })
  const root = graph.getNode(graph.rootId)
  if (!root) throw new Error('Expected the document root')
  graph.updateNode(root.id, {
    pluginData: withPluginData(root.pluginData, penSchemaVersion, '2.26')
  })

  const written = writePenDocument(graph)
  const writtenGroup =
    written.children.find((child) => child.id === node.id) ??
    written.children[0]?.children?.find((child) => child.id === node.id)
  expect(writtenGroup?.children?.[0]).toMatchObject({
    textGrowth: 'auto',
    metadata: { type: 'brutal:browser-text', rendering: 'paragraph', noWrap: true }
  })
  const reopened = parsePenFile(JSON.stringify(written))
  expect(reopened.getNode(node.id)?.pluginData).toContainEqual(source)
  expect(readPluginData(reopened.getNode(node.id)?.pluginData, slideOrder)).toBe(order)
  const reopenedText = reopened.getNode(text.id)
  expect(reopenedText).toMatchObject({
    text: 'Relay ready',
    parentId: node.id,
    textAutoResize: 'WIDTH_AND_HEIGHT',
    maxLines: 1
  })
  expect(readPluginData(reopenedText?.pluginData, browserTextRendering)).toBe('paragraph')

  graph.updateNode(node.id, { pluginData: [{ ...source, value: '{"url":"incomplete"}' }] })
  expect(() => writePenDocument(graph)).toThrow('Plugin content')
})

test.each([
  { textAutoResize: 'NONE' },
  { textTruncation: 'ENDING' },
  { maxLines: 2 },
  { text: 'Line one\nLine two' },
  { pluginData: [] }
] satisfies Partial<SceneNode>[])(
  'rejects line limits outside the browser auto-text case: %j',
  (limits) => {
    const { graph, node } = ordinary('TEXT')
    graph.updateNode(node.id, {
      text: 'Menu label',
      textAutoResize: 'WIDTH_AND_HEIGHT',
      maxLines: 1,
      pluginData: withPluginData([], OPEN_PENCIL_PLUGIN_DATA.browserTextRendering, 'paragraph'),
      ...limits
    })
    expect(() => writePenDocument(graph)).toThrow('The non-default maxLines property')
  }
)

test.each([
  { padding: [5, 10, 5, 10], mode: 'INDIVIDUAL' },
  { padding: [5, 10], mode: undefined }
])('reads padding presentation from the authored array $padding', ({ padding, mode }) => {
  const graph = parsePenFile(
    JSON.stringify({
      version: '2.21',
      children: [
        {
          id: 'padding',
          type: 'frame',
          width: 300,
          height: 100,
          padding
        }
      ]
    })
  )
  expect(
    readPluginData(graph.getNode('padding')?.pluginData, OPEN_PENCIL_PLUGIN_DATA.paddingMode)
  ).toBe(mode)
  expect(writePenDocument(graph).children[0].padding).toEqual([5, 10])
})
test('rejects invalid distribution metadata instead of silently exporting another alignment', () => {
  const { graph, node } = ordinary('FRAME')
  graph.updateNode(node.id, {
    pluginData: [
      {
        pluginId: OPEN_PENCIL_PLUGIN_ID,
        key: OPEN_PENCIL_PLUGIN_DATA.mainAxisDistribution.key,
        value: 'invalid'
      }
    ]
  })
  expect(() => writePenDocument(graph)).toThrow('Invalid distribution metadata')
})
test.each([[], [1], [1, 2, 3], [1, 2, 3, 4, 5]].map((padding) => ({ padding })))(
  'rejects malformed padding length instead of truncating %j',
  ({ padding }) => {
    expect(() =>
      parsePenFile(
        JSON.stringify({ version: '2.21', children: [{ type: 'frame', id: 'bad', padding }] })
      )
    ).toThrow()
  }
)
test.each([
  { sides: [0, 0, 0, 0], serialized: 0 },
  { sides: [10, 20, 10, 20], serialized: [10, 20] },
  { sides: [1, 2, 3, 4], serialized: [1, 2, 3, 4] }
])('writes canonical padding $serialized and preserves every side', ({ sides, serialized }) => {
  const { graph, node } = ordinary('FRAME')
  const [paddingTop, paddingRight, paddingBottom, paddingLeft] = sides
  const fields = { paddingTop, paddingRight, paddingBottom, paddingLeft }
  graph.updateNode(node.id, { layoutMode: 'VERTICAL', ...fields })
  const saved = writePenDocument(graph)
  expect<unknown>(saved.children[0].padding).toEqual(serialized)
  expect(parsePenFile(JSON.stringify(saved)).getNode(node.id)).toMatchObject(fields)
})
test('ignores an empty internal FIG canvas but rejects hidden content or paint', () => {
  const { graph } = ordinary()
  const internal = graph.addPage('Internal Only Canvas')
  graph.updateNode(internal.id, { internalOnly: true })
  expect(writePenDocument(graph).children).toHaveLength(1)
  const hidden = graph.createNode('RECTANGLE', internal.id)
  expect(() => writePenDocument(graph)).toThrow(PenExportError)
  graph.deleteNode(hidden.id)
  graph.updateNode(internal.id, {
    fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, visible: true, opacity: 1 }]
  })
  expect(() => writePenDocument(graph)).toThrow(PenExportError)
})

test('accepts an absent FIG symbol ID without ignoring a real component link', () => {
  const { graph, node } = ordinary()
  graph.updateNode(node.id, { componentId: '' })
  expect(writePenDocument(graph).children).toHaveLength(1)
  graph.updateNode(node.id, { componentId: 'real-component' })
  expect(() => writePenDocument(graph)).toThrow(PenExportError)
})

test.each(['FRAME', 'RECTANGLE', 'ELLIPSE', 'POLYGON', 'TEXT', 'GROUP', 'COMPONENT'] as const)(
  'accepts ordinary default %s nodes',
  (type) => {
    const { graph } = ordinary(type)
    expect(writePenDocument(graph).children[0].type).toBeDefined()
  }
)

test.each([
  ['INSIDE', 'inner'],
  ['CENTER', 'center'],
  ['OUTSIDE', 'outer']
] as const)('serializes %s stroke alignment using canonical .pen value %s', (align, expected) => {
  const { graph, node } = ordinary()
  graph.updateNode(node.id, {
    strokes: [
      {
        type: 'SOLID',
        color: { r: 0, g: 0, b: 0, a: 1 },
        opacity: 1,
        visible: true,
        weight: 2,
        align
      }
    ]
  })
  const serialized = writePenFile(graph)
  expect(parsePenDocument(serialized).children[0].strokeAlignment).toBe(expected)
  expect(parsePenFile(serialized).getNode(node.id)?.strokes[0].align).toBe(align)
})
