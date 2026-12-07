import { describe, expect, test } from 'bun:test'

import {
  parsePenFile,
  parsePenDocument,
  writePenFile,
  writePenDocument,
  PenExportError
} from '@open-pencil/pen'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { getNodeLocalMatrix } from '@open-pencil/scene-graph/coordinate'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  OPEN_PENCIL_PLUGIN_ID,
  readPluginData,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'

import { parseDocument } from '../helpers/document'

function ordinary(type: SceneNode['type'] = 'RECTANGLE') {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const node = graph.createNode(type, page.id)
  return { graph, node }
}

describe('bounded .pen writer', () => {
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

  test('edited frame, shape and text roundtrip through 2.21 JSON', () => {
    const graph = parseDocument([
      {
        id: 'frame',
        type: 'frame',
        layout: 'none',
        x: 20,
        y: 30,
        width: 300,
        height: 200,
        fill: '#FFFFFF',
        children: [
          {
            id: 'box',
            type: 'rectangle',
            x: 14,
            y: 18,
            width: 90,
            height: 50,
            fill: '#FF000080',
            cornerRadius: [2, 3, 4, 5],
            stroke: '#000000',
            strokeWidth: 2,
            strokeAlignment: 'inside',
            effect: { type: 'shadow', blur: 4, offset: { x: 2, y: 3 }, color: '#00000040' }
          },
          {
            id: 'text',
            type: 'text',
            content: 'Before',
            width: 150,
            height: 30,
            textGrowth: 'fixed-width-height',
            fill: '#223344',
            fontSize: 20
          }
        ]
      }
    ])
    graph.updateNode('box', { width: 120, x: 25 })
    graph.updateNode('text', { text: 'Edited text', fontWeight: 700 })
    const source = writePenFile(graph)
    expect(
      parsePenDocument(source).children[0]?.children?.find((node) => node.id === 'text')?.fontWeight
    ).toBe('700')
    const read = parsePenFile(source)
    expect(writePenDocument(read).version).toBe('2.21')
    expect(read.getNode('frame')?.childIds).toEqual(['box', 'text'])
    expect(read.getNode('frame')?.layoutMode).toBe('NONE')
    expect(read.getNode('box')).toMatchObject({
      width: 120,
      x: 25,
      independentCorners: true,
      topLeftRadius: 2
    })
    expect(read.getNode('box')?.fills[0].opacity).toBeCloseTo(128 / 255, 6)
    expect(read.getNode('box')?.strokes[0]).toMatchObject({ weight: 2, align: 'INSIDE' })
    expect(read.getNode('box')?.effects[0]).toMatchObject({
      type: 'DROP_SHADOW',
      radius: 4,
      offset: { x: 2, y: 3 }
    })
    expect(read.getNode('text')).toMatchObject({
      text: 'Edited text',
      fontWeight: 700,
      fontSize: 20
    })
  })

  test.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true]
  ])('preserves transformed corners with flips %s/%s', (flipX, flipY) => {
    const { graph, node } = ordinary()
    graph.updateNode(node.id, { x: 24, y: 31, width: 80, height: 47, rotation: 33, flipX, flipY })
    const before = getNodeLocalMatrix(node)
    const read = parsePenFile(writePenFile(graph)).getNode(node.id)
    expect(read).toBeDefined()
    if (read)
      getNodeLocalMatrix(read).forEach((value, index) =>
        expect(value).toBeCloseTo(before[index], 7)
      )
  })

  test('preserves paths, arcs, polygon count and reusable frame definitions', () => {
    const graph = parseDocument([
      {
        id: 'path',
        type: 'path',
        width: 60,
        height: 40,
        geometry: 'M 2 3 C 8 9 40 5 55 35 Z',
        viewBox: [0, 0, 60, 40],
        fill: '#123456'
      },
      { id: 'arc', type: 'ellipse', startAngle: 10, sweepAngle: 120, innerRadius: 0.4 },
      { id: 'polygon', type: 'polygon', polygonCount: 7 },
      { id: 'component', type: 'frame', reusable: true, layout: 'none' }
    ])
    const read = parsePenFile(writePenFile(graph))
    expect(read.getNode('path')?.vectorNetwork).toEqual(graph.getNode('path')?.vectorNetwork)
    expect(read.getNode('arc')?.arcData).toEqual(graph.getNode('arc')?.arcData)
    expect(read.getNode('polygon')?.pointCount).toBe(7)
    expect(read.getNode('component')?.type).toBe('COMPONENT')
  })

  test('refuses non-finite geometry and page paints before JSON can erase them', () => {
    const { graph, node } = ordinary()
    graph.updateNode(node.id, { width: Infinity })
    expect(() => writePenFile(graph)).toThrow('Non-finite numbers')
    graph.updateNode(node.id, { width: 100 })
    const page = graph.getPages()[0]
    graph.updateNode(page.id, {
      fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, visible: true, opacity: 1 }]
    })
    expect(() => writePenFile(graph)).toThrow('Move the content into a frame')
  })

  test.each([
    { type: 'INSTANCE' },
    { layoutMode: 'GRID' },
    { locked: true },
    { cornerSmoothing: 0.5 },
    { boundVariables: { opacity: 'variable' } },
    { textDecoration: 'UNDERLINE' },
    {
      fills: [
        { type: 'GRADIENT_DIAMOND', color: { r: 0, g: 0, b: 0, a: 1 }, visible: true, opacity: 1 }
      ]
    }
  ] satisfies Partial<SceneNode>[])(
    'rejects unsupported content with node paths and does not mutate the graph: %j',
    (changes) => {
      const { graph, node } = ordinary()
      graph.updateNode(node.id, changes)
      const before = structuredClone(node)
      try {
        writePenFile(graph)
        throw new Error('Expected export rejection')
      } catch (error) {
        expect(error).toBeInstanceOf(PenExportError)
        if (error instanceof PenExportError) {
          expect(error.diagnostics[0].nodeId).toBe(node.id)
          expect(error.diagnostics[0].path).toStartWith('/children/0/')
          expect(error.message).toContain('Keep the original file')
        }
      }
      expect(node).toEqual(before)
    }
  )

  test('points to a Brutal copy when shadow spread blocks Pen export', () => {
    const graph = parseDocument(
      [
        {
          id: 'legacy-shadow',
          type: 'rectangle',
          width: 40,
          height: 30,
          effect: { type: 'shadow', blur: 12, spread: 9, color: '#00000080' }
        }
      ],
      { version: '2.6' }
    )
    expect(() => writePenFile(graph)).toThrow('Use Save As to save a new .brut copy')

    graph.updateNode('legacy-shadow', { locked: true })
    expect(() => writePenFile(graph)).toThrow('simplify a copy before exporting')
    expect(() => writePenFile(graph)).not.toThrow('Use Save As to save a new .brut copy')
  })
})
