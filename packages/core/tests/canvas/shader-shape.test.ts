import { expect, test } from 'bun:test'

import { expectDefined } from '#core-tests/helpers/assert'

import { SceneGraph, type VectorNetwork } from '@open-pencil/scene-graph'

import { SkiaRenderer } from '#core/canvas/renderer'
import { rasterizeShaderShape } from '#core/canvas/shader-shape'
import { getCanvasKit } from '#core/canvaskit'

const ck = await getCanvasKit()
const size = { width: 32, height: 32 }
const alphaAt = (alpha: Uint8Array, x: number, y: number) => alpha[y * size.width + x]

test('rasterizes a partial ellipse with top-first rows and ignores its paint and position', () => {
  const graph = new SceneGraph()
  const arc = graph.createNode('ELLIPSE', graph.getPages()[0].id, {
    ...size,
    x: 500,
    y: 600,
    fills: [],
    arcData: { startingAngle: 0, endingAngle: Math.PI, innerRadius: 0 }
  })

  const alpha = rasterizeShaderShape(ck, graph, arc, size)
  expect(alpha).toHaveLength(32 * 32)
  expect(alphaAt(alpha, 16, 8)).toBe(0)
  expect(alphaAt(alpha, 16, 24)).toBe(255)
  expect(alpha.some((value) => value > 0 && value < 255)).toBe(true)
})

test('a same-size edit changes which part of a vector falls inside the mask', () => {
  const graph = new SceneGraph()
  const triangle = (right: boolean): VectorNetwork => ({
    vertices: [
      { x: 0, y: 0 },
      { x: 32, y: 0 },
      { x: right ? 32 : 0, y: 32 }
    ],
    segments: [0, 1, 2].map((start) => ({
      start,
      end: (start + 1) % 3,
      tangentStart: { x: 0, y: 0 },
      tangentEnd: { x: 0, y: 0 }
    })),
    regions: [{ windingRule: 'NONZERO', loops: [[0, 1, 2]] }]
  })
  const node = graph.createNode('VECTOR', graph.getPages()[0].id, {
    ...size,
    vectorNetwork: triangle(true)
  })
  expect(alphaAt(rasterizeShaderShape(ck, graph, node, size), 25, 16)).toBe(255)
  graph.updateNode(node.id, { vectorNetwork: triangle(false) })
  const edited = expectDefined(graph.getNode(node.id), 'edited vector')
  expect(alphaAt(rasterizeShaderShape(ck, graph, edited, size), 25, 16)).toBe(0)
})

test('keeps holes from boolean subtraction without disposing a borrowed renderer', () => {
  const graph = new SceneGraph()
  const node = graph.createNode('BOOLEAN_OPERATION', graph.getPages()[0].id, {
    ...size,
    booleanOperation: 'SUBTRACT'
  })
  graph.createNode('RECTANGLE', node.id, size)
  graph.createNode('RECTANGLE', node.id, { x: 8, y: 8, width: 16, height: 16 })
  const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(1, 1), 'borrowed surface'))
  try {
    const alpha = rasterizeShaderShape(ck, graph, node, size, renderer)
    expect(alphaAt(alpha, 16, 16)).toBe(0)
    expect(alphaAt(alpha, 4, 4)).toBe(255)
    expect(renderer.isDestroyed()).toBe(false)
  } finally {
    renderer.destroy()
  }
})

test('preserves rounded corners and rasterizes horizontal line outlines', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const rounded = graph.createNode('RECTANGLE', page.id, { ...size, cornerRadius: 10 })
  const roundedMask = rasterizeShaderShape(ck, graph, rounded, size)
  expect(alphaAt(roundedMask, 0, 0)).toBe(0)
  expect(alphaAt(roundedMask, 16, 1)).toBe(255)

  const line = graph.createNode('LINE', page.id, { width: size.width, height: 0 })
  const lineMask = rasterizeShaderShape(ck, graph, line, { width: size.width, height: 3 })
  expect(alphaAt(lineMask, 16, 1)).toBe(255)
})
