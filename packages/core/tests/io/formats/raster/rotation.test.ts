import { expect, test } from 'bun:test'

import { expectDefined } from '#core-tests/helpers/assert'

import { SceneGraph } from '@open-pencil/scene-graph'
import { colorToFill } from '@open-pencil/scene-graph/color'

import {
  createCanvasKitRasterCodec,
  headlessRenderNodes,
  initCanvasKit
} from '#core/io/formats/raster'

async function png(graph: SceneGraph, ids: string[]) {
  const data = expectDefined(
    await headlessRenderNodes(graph, graph.getPages()[0].id, ids, { format: 'PNG' }),
    'exported PNG'
  )
  return expectDefined(
    createCanvasKitRasterCodec(await initCanvasKit()).decode(data),
    'decoded PNG'
  )
}

test('exports a rotated page-level rectangle and a second selected shape at their world positions', async () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const red = graph.createNode('RECTANGLE', page.id, {
    x: 420,
    y: 270,
    width: 100,
    height: 80,
    rotation: 90,
    fills: [colorToFill('#f00')]
  })
  const green = graph.createNode('RECTANGLE', page.id, {
    x: 540,
    y: 290,
    width: 20,
    height: 20,
    fills: [colorToFill('#0f0')]
  })
  const rotated = await png(graph, [red.id])
  expect([rotated.width, rotated.height]).toEqual([80, 100])
  expect(rotated.data.every((v, i) => v === (i % 4 === 0 || i % 4 === 3 ? 255 : 0))).toBe(true)
  const mixed = await png(graph, [red.id, green.id])
  expect([mixed.width, mixed.height]).toEqual([130, 100])
  for (const [x, y, expected] of [
    [40, 50, [255, 0, 0, 255]],
    [95, 50, [0, 0, 0, 0]],
    [120, 40, [0, 255, 0, 255]]
  ] as const) {
    const at = 4 * (mixed.width * y + x)
    expect(Array.from(mixed.data.slice(at, at + 4))).toEqual([...expected])
  }
})

test.each([false, true])(
  'exports a rotated child under an oblique parent with flipX %s',
  async (flipX) => {
    const graph = new SceneGraph()
    const parent = graph.createNode('FRAME', graph.getPages()[0].id, {
      x: 250,
      y: 160,
      width: 120,
      height: 90,
      rotation: 30,
      flipX
    })
    const child = graph.createNode('RECTANGLE', parent.id, {
      x: 20,
      y: 10,
      width: 40,
      height: 20,
      rotation: -10,
      fills: [colorToFill('#00f')]
    })
    const image = await png(graph, [child.id])
    expect([image.width, image.height]).toEqual([45, 33])
    const center = 4 * (Math.floor(image.width / 2) + image.width * Math.floor(image.height / 2))
    expect(Array.from(image.data.slice(center, center + 4))).toEqual([0, 0, 255, 255])
    expect(image.data[3]).toBe(0)
    const area = image.data.reduce((sum, v, i) => sum + (i % 4 === 3 ? v / 255 : 0), 0)
    expect(Math.abs(area - 800)).toBeLessThan(5)
  }
)
