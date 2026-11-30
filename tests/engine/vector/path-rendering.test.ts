import { describe, expect, test } from 'bun:test'

import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { vectorNetworkToPath } from '@open-pencil/core/vector'
import type { VectorNetwork } from '@open-pencil/scene-graph'

const ck = await getCanvasKit()

function mixedNetwork(): VectorNetwork {
  return {
    vertices: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
      { x: 50, y: 50 },
      { x: 90, y: 50 }
    ],
    segments: [
      { start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } },
      { start: 1, end: 2, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } },
      { start: 2, end: 3, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } },
      { start: 3, end: 0, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } },
      { start: 4, end: 5, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }
    ],
    regions: [{ windingRule: 'NONZERO', loops: [[0, 1, 2, 3]] }]
  }
}

describe('vectorNetworkToPath', () => {
  test('preserves open segments alongside filled regions', () => {
    const paths = vectorNetworkToPath(ck, mixedNetwork())
    try {
      expect(paths).toHaveLength(2)
      expect(paths[0].toCmds()).toEqual(
        new Float32Array([
          ck.MOVE_VERB,
          0,
          0,
          ck.LINE_VERB,
          10,
          0,
          ck.LINE_VERB,
          10,
          10,
          ck.LINE_VERB,
          0,
          10,
          ck.LINE_VERB,
          0,
          0,
          ck.CLOSE_VERB
        ])
      )
      expect(paths[0].getFillType()).toBe(ck.FillType.Winding)
      expect(paths[1].toCmds()).toEqual(
        new Float32Array([ck.MOVE_VERB, 50, 50, ck.LINE_VERB, 90, 50])
      )
    } finally {
      for (const path of paths) path.delete()
    }
  })

  test('does not duplicate open segments when region loops share their closed segments', () => {
    const network = mixedNetwork()
    network.regions.push({ windingRule: 'EVENODD', loops: [[0, 1, 2, 3]] })

    const paths = vectorNetworkToPath(ck, network)
    try {
      expect(paths).toHaveLength(3)
      expect(paths[1].toCmds()).toEqual(paths[0].toCmds())
      expect(paths[1].getFillType()).toBe(ck.FillType.EvenOdd)
      expect(paths[2].toCmds()).toEqual(
        new Float32Array([ck.MOVE_VERB, 50, 50, ck.LINE_VERB, 90, 50])
      )
    } finally {
      for (const path of paths) path.delete()
    }
  })
})
