import { describe, expect, test } from 'bun:test'

import { parsePenFile, writePenDocument, writePenFile, type PenNode } from '@open-pencil/pen'

import { getNodeOrThrow } from './helpers/assert'
import { parseDocument } from './helpers/document'

const RED = { r: 1, g: 0, b: 0, a: 1 }

function rectangle(fields: Partial<PenNode>): PenNode {
  return { id: 'shape', type: 'rectangle', width: 100, height: 80, ...fields }
}

function strokeOf(fields: Partial<PenNode>) {
  return getNodeOrThrow(parseDocument([rectangle(fields)]), 'shape')
}

describe('parsePenFile — strokes (#1324)', () => {
  test('reads a stroke paint with a sibling width, centred by default', () => {
    const node = strokeOf({ stroke: '#FF0000', strokeWidth: 4 })
    expect(node.strokes).toHaveLength(1)
    expect(node.strokes[0]).toMatchObject({ type: 'SOLID', color: RED, weight: 4, align: 'CENTER' })
  })

  test('draws no stroke without a width, nor a width without a paint', () => {
    expect(strokeOf({ stroke: '#FF0000' }).strokes).toEqual([])
    expect(strokeOf({ strokeWidth: 4 }).strokes).toEqual([])
  })

  test('maps inner and outer alignment', () => {
    expect(
      strokeOf({ stroke: '#F00', strokeWidth: 2, strokeAlignment: 'inner' }).strokes[0]?.align
    ).toBe('INSIDE')
    expect(
      strokeOf({ stroke: '#F00', strokeWidth: 2, strokeAlignment: 'outer' }).strokes[0]?.align
    ).toBe('OUTSIDE')
  })

  test('stacks a list of stroke paints, the last on top', () => {
    const node = strokeOf({ stroke: ['#FF0000', '#0000FF80'], strokeWidth: 4 })
    expect(node.strokes.map((stroke) => stroke.color)).toEqual([
      RED,
      { r: 0, g: 0, b: 1, a: 128 / 255 }
    ])
    expect(node.strokes.every((stroke) => stroke.weight === 4)).toBe(true)
  })

  test('reads per-side widths, a missing side being zero', () => {
    const node = strokeOf({ stroke: '#F00', strokeWidth: { top: 2, right: 8, left: 4 } })
    expect(node.independentStrokeWeights).toBe(true)
    expect([
      node.borderTopWeight,
      node.borderRightWeight,
      node.borderBottomWeight,
      node.borderLeftWeight
    ]).toEqual([2, 8, 0, 4])
    expect(node.strokes[0]?.weight).toBe(8)
  })

  test('reads caps and joins', () => {
    const node = strokeOf({
      stroke: '#000',
      strokeWidth: 10,
      strokeLinecap: 'round',
      strokeLinejoin: 'bevel'
    })
    expect(node.strokeCap).toBe('ROUND')
    expect(node.strokeJoin).toBe('BEVEL')
  })

  test('skips a disabled stroke paint by hiding it', () => {
    const node = strokeOf({
      stroke: { type: 'color', color: '#F00', enabled: false },
      strokeWidth: 2
    })
    expect(node.strokes[0]?.visible).toBe(false)
  })

  test('still reads the 2.8 object form', () => {
    const node = strokeOf({
      stroke: { align: 'inside', thickness: { bottom: 1 }, fill: '#FF0000' }
    })
    expect(node.strokes[0]).toMatchObject({ color: RED, align: 'INSIDE', weight: 1 })
    expect(node.borderBottomWeight).toBe(1)
  })

  test('reads stacked and gradient paints inside a Script stroke object', () => {
    const node = strokeOf({
      stroke: {
        thickness: 3,
        align: 'outside',
        cap: 'round',
        fill: [
          { type: 'color', color: '#FF0000' },
          {
            type: 'gradient',
            colors: [
              { color: '#000000', position: 0 },
              { color: '#FFFFFF', position: 1 }
            ]
          }
        ]
      }
    })
    expect(node.strokes).toHaveLength(2)
    expect(node.strokes[0]).toMatchObject({ color: RED, weight: 3, align: 'OUTSIDE', cap: 'ROUND' })
    expect(node.strokes[1]).toMatchObject({
      type: 'GRADIENT_LINEAR',
      weight: 3,
      align: 'OUTSIDE',
      cap: 'ROUND'
    })
  })

  test('resolves and binds a variable width', () => {
    const graph = parseDocument([rectangle({ stroke: '#F00', strokeWidth: '$w' })], {
      variables: { w: { type: 'number', value: 3 } }
    })
    const node = getNodeOrThrow(graph, 'shape')
    expect(node.strokes[0]?.weight).toBe(3)
    expect(node.boundVariables.strokeWeight).toBeDefined()
  })

  test('keeps horizontal and vertical lines solid like Pen when a legacy dashPattern is present', () => {
    const graph = parseDocument([
      {
        id: 'horizontal',
        type: 'line',
        x: 4,
        y: 8,
        width: 100,
        height: 0,
        stroke: { thickness: 2, fill: '#FF0000', dashPattern: [4, 4] }
      },
      {
        id: 'vertical',
        type: 'line',
        width: 0,
        height: 80,
        stroke: { thickness: 1, fill: '#000000', dashPattern: [3, 2] }
      }
    ])
    expect(getNodeOrThrow(graph, 'horizontal')).toMatchObject({
      type: 'LINE',
      x: 4,
      y: 8,
      width: 100,
      height: 0
    })
    expect(getNodeOrThrow(graph, 'horizontal').strokes[0]?.dashPattern).toEqual([])
    expect(getNodeOrThrow(graph, 'vertical')).toMatchObject({ type: 'LINE', width: 0, height: 80 })
    expect(getNodeOrThrow(graph, 'vertical').strokes[0]?.dashPattern).toEqual([])
  })

  test('lets an instance replace its component stroke field by field', () => {
    const graph = parseDocument([
      {
        id: 'button',
        type: 'frame',
        reusable: true,
        width: 80,
        height: 30,
        stroke: '#001155',
        strokeWidth: 2,
        strokeAlignment: 'inner'
      },
      { id: 'recoloured', type: 'ref', ref: 'button', stroke: '#FF0000' }
    ])
    expect(getNodeOrThrow(graph, 'recoloured').strokes[0]).toMatchObject({
      color: RED,
      weight: 2,
      align: 'INSIDE'
    })
  })
})

describe('.pen stroke dash round trips', () => {
  test.each([
    { source: 'signed Pen', pattern: [9, 3, 2, 5] },
    { source: 'odd with zero and fractions', pattern: [9.5, 0, 0.25, 2, 1] }
  ])('keeps the strokeDash on every paint %j', ({ pattern: fixturePattern }) => {
    const pattern = [...fixturePattern]
    const graph = parseDocument(
      [
        {
          id: 'page',
          type: 'page',
          children: [rectangle({ stroke: ['#F00', '#000'], strokeWidth: 3, strokeDash: pattern })]
        }
      ],
      { version: '2.26' }
    )
    const shape = getNodeOrThrow(graph, 'shape')
    expect(shape.strokes.map((stroke) => stroke.dashPattern)).toEqual([pattern, pattern])
    expect(shape.strokes[0]?.dashPattern).not.toBe(shape.strokes[1]?.dashPattern)
    const document = writePenDocument(graph)
    expect(document.version).toBe('2.26')
    expect(document.children[0]?.children?.[0]?.strokeDash).toEqual(pattern)
    const reopened = getNodeOrThrow(parsePenFile(writePenFile(graph)), 'shape')
    expect(reopened.strokes.map((stroke) => stroke.dashPattern)).toEqual([pattern, pattern])
  })

  test.each([[[8, 2]], [[]]])(
    'keeps an explicit solid override of a component with strokeDash %j',
    (pattern) => {
      const graph = parseDocument([
        {
          id: 'component',
          type: 'frame',
          reusable: true,
          width: 100,
          height: 80,
          stroke: '#F00',
          strokeWidth: 3,
          strokeDash: pattern
        },
        { id: 'solid', type: 'ref', ref: 'component', strokeDash: [] },
        rectangle({ stroke: '#000', strokeWidth: 4 })
      ])
      const document = writePenDocument(graph)
      expect(document.children[1]?.strokeDash).toEqual([])
      expect(document.children[2]?.strokeDash).toBeUndefined()
      const reopened = parsePenFile(writePenFile(graph))
      expect(getNodeOrThrow(reopened, 'component').strokes[0]?.dashPattern).toEqual(pattern)
      expect(getNodeOrThrow(reopened, 'solid').strokes[0]?.dashPattern).toEqual([])
    }
  )

  test('reports differing paint patterns that a single strokeDash array cannot represent', () => {
    const graph = parseDocument([
      rectangle({ stroke: ['#F00', '#000'], strokeWidth: 3, strokeDash: [8, 2] })
    ])
    const shape = getNodeOrThrow(graph, 'shape')
    graph.updateNode(shape.id, {
      strokes: shape.strokes.map((stroke, index) =>
        index === 0 ? stroke : { ...stroke, dashPattern: [3, 4] }
      )
    })
    expect(() => writePenDocument(graph)).toThrow('All stroke paints must share the same geometry.')
  })
})
