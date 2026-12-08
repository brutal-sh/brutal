import { expect, test } from 'bun:test'

import { expectDefined } from '#core-tests/helpers/assert'

import { SceneGraph } from '@open-pencil/scene-graph'
import { colorToFill } from '@open-pencil/scene-graph/color'

import { SkiaRenderer } from '#core/canvas/renderer'
import { renderSceneToCanvas } from '#core/canvas/renderer/pipeline'
import { getCanvasKit } from '#core/canvaskit'

const ck = await getCanvasKit()
const solid = (r: number, g: number, b: number) => colorToFill({ r, g, b, a: 1 })

test('a rotated shader target samples the earlier artwork through its isolated ancestor clip', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  graph.createNode('RECTANGLE', page.id, { width: 80, height: 80, fills: [solid(0, 1, 1)] })
  const frame = graph.createNode('FRAME', page.id, {
    x: 20,
    y: 20,
    width: 30,
    height: 30,
    opacity: 0.5,
    clipsContent: true,
    fills: []
  })
  graph.createNode('RECTANGLE', frame.id, { width: 50, height: 30, fills: [solid(0, 1, 0)] })
  graph.createNode('RECTANGLE', frame.id, {
    x: 24,
    y: 6,
    width: 20,
    height: 12,
    rotation: 90,
    fills: [solid(1, 0, 0)],
    effects: [
      {
        type: 'SHADER',
        visible: true,
        offset: { x: 0, y: 0 },
        radius: 0,
        spread: 0,
        color: { r: 0, g: 0, b: 0, a: 0 },
        shader: {
          url: '',
          source: '/** @default pencil:background */\nuniform sampler2D backdrop;',
          uniforms: {}
        }
      }
    ]
  })
  graph.createNode('RECTANGLE', page.id, { width: 80, height: 80, fills: [solid(1, 0, 1)] })

  const surface = expectDefined(ck.MakeSurface(80, 80))
  const renderer = new SkiaRenderer(ck, surface)
  let samples: number[][] = []
  renderer.fragmentEffectRenderer = (_shader, input, _logicalSize, backdrop) => {
    const captured = expectDefined(backdrop)
    const bytesAt = (x: number, y: number) => {
      const offset = (y * captured.width + x) * 4
      return Array.from(captured.data.subarray(offset, offset + 4))
    }
    samples = [bytesAt(10, 2), bytesAt(10, 11)]
    return input.data
  }
  try {
    renderSceneToCanvas(renderer, surface.getCanvas(), graph, page.id)
    expect(samples).toEqual([
      [0, 255, 255, 255],
      [0, 255, 128, 255]
    ])
  } finally {
    renderer.destroy()
  }
})
