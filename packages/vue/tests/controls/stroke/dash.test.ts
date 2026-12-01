import { expect, test } from 'bun:test'

import { DEFAULT_STROKE, setDash, setGap } from '#vue/controls/stroke/helpers'

test('editing the first dash or gap preserves the rest of the custom pattern', () => {
  const stroke = { ...DEFAULT_STROKE, dashPattern: [9, 3, 2, 5] }
  expect(setDash(stroke, 12).dashPattern).toEqual([12, 3, 2, 5])
  expect(setGap(stroke, 4).dashPattern).toEqual([9, 4, 2, 5])
  expect(stroke.dashPattern).toEqual([9, 3, 2, 5])
})

test('editing one entry preserves zero in the other and clamps only the edited value', () => {
  expect(setDash({ ...DEFAULT_STROKE, dashPattern: [9, 0, 2, 5] }, 0).dashPattern).toEqual([
    1, 0, 2, 5
  ])
  expect(setGap({ ...DEFAULT_STROKE, dashPattern: [0, 3, 2, 5] }, 0).dashPattern).toEqual([
    0, 1, 2, 5
  ])
  expect(setDash(undefined, 2).dashPattern).toEqual([2, 6])
  expect(setGap({ ...DEFAULT_STROKE, dashPattern: [] }, 2).dashPattern).toEqual([6, 2])
})
