import { expect, test } from 'bun:test'

import { expectDefined } from '#core-tests/helpers/assert'

import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'
import { initCanvasKit } from '@open-pencil/core/io/formats/raster'
import type { SceneGraph } from '@open-pencil/scene-graph'

const io = new IORegistry(BUILTIN_IO_FORMATS)
const ck = await initCanvasKit()

async function raster(graph: SceneGraph, nodeId: string) {
  const output = await io.exportContent('png', { graph, target: { scope: 'node', nodeId } })
  if (typeof output.data === 'string') throw new Error('Expected a PNG')
  const image = expectDefined(ck.MakeImageFromEncoded(output.data))
  try {
    const width = image.width()
    const height = image.height()
    const data = expectDefined(
      image.readPixels(0, 0, {
        width,
        height,
        alphaType: ck.AlphaType.Premul,
        colorType: ck.ColorType.RGBA_8888,
        colorSpace: ck.ColorSpace.SRGB
      })
    )
    return { width, height, data }
  } finally {
    image.delete()
  }
}

async function reopenBrutal(graph: SceneGraph) {
  const archive = await io.writeDocument('brut', graph, { renderThumbnail: false })
  const result = await io.readDocument({
    name: 'blur.brut',
    data: typeof archive.data === 'string' ? new TextEncoder().encode(archive.data) : archive.data
  })
  return result.graph
}

test('Pen layer blur keeps its falloff and export bounds through native document save', async () => {
  const square = { type: 'rectangle', width: 128, height: 64, fill: '#6B7280' }
  const group = {
    id: 'group',
    type: 'group',
    effect: { type: 'blur', radius: 12 },
    children: [
      { id: 'blue', type: 'rectangle', width: 60, height: 64, fill: '#2563EB' },
      { id: 'red', type: 'rectangle', x: 72, width: 60, height: 64, fill: '#DC2626' }
    ]
  }
  const data = new TextEncoder().encode(
    JSON.stringify({
      version: '2.25',
      children: [
        { ...square, id: 'unblurred', effect: { type: 'blur', radius: 0 } },
        { ...square, id: 'blurred', effect: { type: 'blur', radius: 8 } },
        group
      ]
    })
  )
  const { graph } = await io.readDocument({ name: 'blur.pen', data })

  expect(await raster(graph, 'unblurred')).toMatchObject({ width: 128, height: 64 })
  const rectangle = await raster(graph, 'blurred')
  expect(rectangle).toMatchObject({ width: 152, height: 88 })
  expect(rectangle.data[44 * 152 * 4 + 3]).toBe(0)

  const rendered = await raster(graph, 'group')
  expect(rendered).toMatchObject({ width: 168, height: 100 })
  expect(rendered.data[50 * 168 * 4 + 3]).toBe(0)
  const gapAlpha = rendered.data[(50 * 168 + 84) * 4 + 3]
  expect(Math.abs(gapAlpha - 81)).toBeLessThanOrEqual(3)

  const reopened = await reopenBrutal(graph)
  const reopenedGroup = expectDefined(
    [...reopened.getAllNodes()].find((node) => node.type === 'GROUP')
  )
  expect(reopenedGroup.effects[0]).toMatchObject({ radius: 12, blurRadiusMode: 'PEN' })
  expect(await raster(reopened, reopenedGroup.id)).toEqual(rendered)
})

test('Pen background blur softens the backdrop inside the layer and keeps it through native save', async () => {
  const stripes = Array.from({ length: 12 }, (_, index) => ({
    type: 'rectangle',
    id: `stripe-${index}`,
    x: 10 + 16 * index,
    y: 12,
    width: 16,
    height: 108,
    fill: index % 2 ? '#d7dfed' : '#26304a'
  }))
  const data = new TextEncoder().encode(
    JSON.stringify({
      version: '2.25',
      children: [
        {
          type: 'frame',
          id: 'scene',
          name: 'Backdrop QA',
          layout: 'none',
          width: 300,
          height: 132,
          fill: '#f3ede5',
          children: [
            ...stripes,
            {
              type: 'rectangle',
              id: 'glass',
              x: 42,
              y: 33,
              width: 128,
              height: 66,
              fill: '#ffffff2e',
              effect: { type: 'background_blur', radius: 12 }
            }
          ]
        }
      ]
    })
  )
  const { graph } = await io.readDocument({ name: 'backdrop.pen', data })
  const png = await raster(graph, 'scene')
  expect(png).toMatchObject({ width: 300, height: 132 })
  const pixel = (x: number, y: number) =>
    png.data.slice((y * png.width + x) * 4, (y * png.width + x) * 4 + 4)
  // The underlying stripes are sharp outside the lens, and the red-channel contrast inside
  // approximates the retained Pen 1.2.27 reference.
  expect([...pixel(66, 20)]).toEqual([215, 223, 237, 255])
  expect([...pixel(82, 20)]).toEqual([38, 48, 74, 255])
  expect(Math.abs(pixel(66, 62)[0] - pixel(82, 62)[0] - 93)).toBeLessThanOrEqual(3)

  const reopened = await reopenBrutal(graph)
  const scene = expectDefined(
    [...reopened.getAllNodes()].find((node) => node.type === 'FRAME' && node.name === 'Backdrop QA')
  )
  const stored = reopened.getChildren(scene.id).find((node) => node.effects.length > 0)
  expect(stored?.effects).toMatchObject([
    { type: 'BACKGROUND_BLUR', radius: 12, blurRadiusMode: 'PEN' }
  ])
  expect(await raster(reopened, scene.id)).toEqual(png)
})

test('Pen drop and inner shadows retain authored blur strength across the native archive', async () => {
  const data = new TextEncoder().encode(
    JSON.stringify({
      version: '2.25',
      children: ['outer', 'inner'].map((shadowType, index) => ({
        type: 'frame',
        id: `frame-${shadowType}`,
        name: `Shadow ${shadowType}`,
        layout: 'none',
        x: index * 270,
        width: 260,
        height: 180,
        fill: '#ffffff',
        children: [
          {
            type: 'rectangle',
            id: `card-${shadowType}`,
            x: 58,
            y: 45,
            width: 136,
            height: 80,
            fill: '#C4DEFC',
            effect: {
              type: 'shadow',
              shadowType,
              blur: 16,
              offset: { x: 12, y: 14 },
              color: '#1a254a80'
            }
          }
        ]
      }))
    })
  )
  const { graph } = await io.readDocument({ name: 'shadow.pen', data })
  const reopened = await reopenBrutal(graph)
  for (const shadowType of ['outer', 'inner']) {
    const pre = await raster(graph, `frame-${shadowType}`)
    const frame = expectDefined(
      [...reopened.getAllNodes()].find(
        (node) => node.name === `Shadow ${shadowType}` && node.type === 'FRAME'
      )
    )
    const card = expectDefined(reopened.getChildren(frame.id)[0])
    expect(card.effects[0]).toMatchObject({
      type: shadowType === 'outer' ? 'DROP_SHADOW' : 'INNER_SHADOW',
      radius: 16,
      blurRadiusMode: 'PEN',
      offset: { x: 12, y: 14 }
    })
    const pixel = (x: number, y: number) =>
      pre.data.slice((y * pre.width + x) * 4, (y * pre.width + x) * 4 + 4)
    const [x, y, red] = shadowType === 'outer' ? [126, 149, 243] : [126, 48, 120]
    expect(Math.abs(pixel(x, y)[0] - red)).toBeLessThanOrEqual(3)
    const whiteControl = shadowType === 'outer' ? pixel(20, 20) : pixel(126, 42)
    expect([...whiteControl]).toEqual([255, 255, 255, 255])
    expect(await raster(reopened, frame.id)).toEqual(pre)
  }
})
