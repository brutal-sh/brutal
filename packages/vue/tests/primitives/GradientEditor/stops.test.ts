import { expect, test } from 'bun:test'

import { ref } from 'vue'

import type { Fill } from '@open-pencil/scene-graph'
import { colorToFill, colorToHex } from '@open-pencil/scene-graph/color'

import { fillSwatchBackground } from '#vue/primitives/Fill/useFill'
import { useGradientStops } from '#vue/primitives/GradientEditor/useGradientStops'

test('adding a stop samples the existing gradient without shifting a hard color edge', () => {
  const red = { position: 0, color: colorToFill('#F02030').color }
  const blue = { position: 1, color: { ...colorToFill('#2040F0').color, a: 0.5 } }
  const hardEdge = { position: 1, color: colorToFill('#19BF65').color }
  const fill = ref<Fill>({
    ...colorToFill('#000000'),
    type: 'GRADIENT_LINEAR',
    gradientStops: [red, blue, hardEdge]
  })
  const controls = useGradientStops(fill, (next) => {
    fill.value = next
  })
  controls.selectStop(2)
  controls.addStop()
  const [start, midpoint, beforeEdge, afterEdge] = controls.stops.value
  expect([start, beforeEdge, afterEdge]).toEqual([red, blue, hardEdge])
  expect(midpoint.position).toBe(0.5)
  expect(colorToHex(midpoint.color).toLowerCase()).toBe('#883090')
  expect(midpoint.color.a).toBe(0.75)
  expect(controls.activeStopIndex.value).toBe(1)
})

test('one remaining gradient stop stays editable and has valid solid previews', () => {
  const fill = ref<Fill>({
    ...colorToFill('#000000'),
    type: 'GRADIENT_LINEAR',
    opacity: 0.5,
    gradientStops: [
      { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
      { position: 1, color: { r: 0, g: 0, b: 1, a: 0.5 } }
    ]
  })
  const controls = useGradientStops(fill, (next) => {
    fill.value = next
  })
  controls.selectStop(1)
  controls.removeStop(0)
  expect(fill.value.gradientStops).toEqual([{ position: 1, color: { r: 0, g: 0, b: 1, a: 0.5 } }])
  expect(controls.activeStopIndex.value).toBe(0)
  expect(controls.barBackground.value).toBe('rgba(0, 0, 255, 0.5)')
  expect(fillSwatchBackground(fill.value)).toBe('rgba(0, 0, 255, 0.25)')
  controls.removeStop(0)
  expect(fill.value.gradientStops).toHaveLength(1)
  controls.updateStopColor(0, '00ff00')
  expect(fill.value.gradientStops?.[0].color).toMatchObject({ r: 0, g: 1, b: 0 })
  controls.addStop()
  expect(fill.value.gradientStops).toHaveLength(2)
})

test('entering Mesh with no selected vertex keeps the shared color model valid', () => {
  const fill = ref<Fill>({
    ...colorToFill('#000000'),
    type: 'GRADIENT_LINEAR',
    gradientStops: [
      { position: 0, color: colorToFill('#000000').color },
      { position: 1, color: colorToFill('#FFFFFF').color }
    ]
  })
  const controls = useGradientStops(fill, (next) => {
    fill.value = next
  })
  controls.setSubtype('GRADIENT_MESH')
  expect(controls.activeStopIndex.value).toBe(-1)
  expect(fill.value.meshGradient?.points).toHaveLength(9)
  expect(controls.activeColor.value).toEqual(colorToFill('#000000').color)
  controls.setSubtype('GRADIENT_LINEAR')
  expect(fill.value.gradientStops).toHaveLength(2)
})
