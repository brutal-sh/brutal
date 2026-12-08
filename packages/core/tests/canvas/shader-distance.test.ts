import { expect, test } from 'bun:test'

import { shapeDistanceField } from '#core/canvas/shader-distance'

function mask(width: number, height: number, alphaAt: (x: number, y: number) => number) {
  return Uint8Array.from({ length: width * height }, (_, i) =>
    alphaAt(i % width, Math.floor(i / width))
  )
}

function pixel(field: Float32Array, width: number, x: number, y: number) {
  const index = (y * width + x) * 4
  return Array.from(field.subarray(index, index + 4))
}

test('interpolates the 50 percent contour and reports logical distance at two resolutions', () => {
  // Both ramps cross exactly at the middle of the same 10-unit shape.
  for (const [width, height] of [
    [5, 9],
    [10, 18]
  ]) {
    const alpha = mask(width, height, (x) => {
      const logicalX = (x + 0.5) * (10 / width)
      return Math.round(255 * Math.max(0, Math.min(1, (logicalX - 3) / 4)))
    })
    const field = shapeDistanceField(alpha, width, height, 10, 9)
    const sampleX = Math.floor(width / 2)
    const sampleY = Math.floor(height / 2)
    const [distance, gx, gy, coverage] = pixel(field, width, sampleX, sampleY)
    expect(distance).toBeCloseTo((sampleX + 0.5) * (10 / width) - 5, 1)
    expect(gx).toBeCloseTo(1)
    expect(gy).toBeCloseTo(0)
    expect(coverage).toBe(1)
  }
})

test('finds Euclidean distance using different X and Y sample sizes', () => {
  const width = 5
  const height = 5
  const alpha = mask(width, height, (x, y) => (x === 2 && y === 2 ? 255 : 0))
  const field = shapeDistanceField(alpha, width, height, 10, 15)
  expect(pixel(field, width, 2, 2)).toEqual([1, 0, 0, 1])
  expect(pixel(field, width, 1, 2)[0]).toBe(-1)
  expect(pixel(field, width, 2, 1)[0]).toBe(-1.5)
  // The closest sampled crossing is 2 units across and 1.5 units up.
  expect(pixel(field, width, 1, 3)[0]).toBe(-2.5)
})

test('points inward along positive GLSL Y when the opaque area is above the edge', () => {
  const width = 7
  const height = 7
  const alpha = mask(width, height, (_, y) => (y < 3 ? 255 : 0))
  const field = shapeDistanceField(alpha, width, height, width, height)
  expect(pixel(field, width, 3, 2)).toEqual([0.5, 0, 1, 1])
  expect(pixel(field, width, 3, 3)).toEqual([-0.5, 0, 1, 1])
})

test('keeps empty and solid masks finite, including one sample', () => {
  const empty = shapeDistanceField(Uint8Array.of(0), 1, 1, 3, 4)
  expect(Array.from(empty)).toEqual([-5, 0, 0, 1])
  const solid = shapeDistanceField(Uint8Array.of(255), 1, 1, 3, 4)
  expect(Array.from(solid)).toEqual([1.5, 0, 0, 1])
})
