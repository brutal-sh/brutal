import { computed, ref, type Ref } from 'vue'

import type { Fill, GradientStop, GradientTransform } from '@open-pencil/scene-graph'
import { colorToCSS } from '@open-pencil/scene-graph/color'
import { BLACK, WHITE } from '@open-pencil/scene-graph/constants'
import { DEFAULT_GRADIENT_TRANSFORM } from '@open-pencil/scene-graph/gradient'
import { createMeshGradient } from '@open-pencil/scene-graph/gradient/mesh'
import type { Color } from '@open-pencil/scene-graph/primitives'

import { useColorModel } from '#vue/controls/color-model/use'

type GradientSubtype =
  | 'GRADIENT_LINEAR'
  | 'GRADIENT_RADIAL'
  | 'GRADIENT_ANGULAR'
  | 'GRADIENT_DIAMOND'
  | 'GRADIENT_MESH'

const SUBTYPES: { value: GradientSubtype; label: string }[] = [
  { value: 'GRADIENT_LINEAR', label: 'Linear' },
  { value: 'GRADIENT_RADIAL', label: 'Radial' },
  { value: 'GRADIENT_ANGULAR', label: 'Angular' },
  { value: 'GRADIENT_DIAMOND', label: 'Diamond' },
  { value: 'GRADIENT_MESH', label: 'Mesh' }
]

/**
 * Returns gradient-stop state and mutation helpers for a fill.
 *
 * Use this composable for gradient editors that need subtype switching,
 * active-stop selection, stop dragging, and stop color/opacity editing.
 */
export function useGradientStops(fill: Ref<Fill>, onUpdate: (fill: Fill) => void) {
  const activeStopIndex = ref(0)
  const stops = computed(() => fill.value.gradientStops ?? [])
  const subtype = computed(() => fill.value.type as GradientSubtype)

  const activeColor = computed(() => {
    const s = stops.value
    if (!s.length) return fill.value.color
    return s[Math.max(0, Math.min(activeStopIndex.value, s.length - 1))].color
  })

  const barBackground = computed(() => {
    if (stops.value.length === 1) return colorToCSS(stops.value[0].color)
    return stops.value.length
      ? `linear-gradient(to right, ${stops.value.map((s) => `${colorToCSS(s.color)} ${s.position * 100}%`).join(', ')})`
      : ''
  })

  function emitStops(newStops: GradientStop[]) {
    onUpdate({ ...fill.value, gradientStops: newStops })
  }

  /** Figma keeps the transform across kinds, so a radial gradient grows from the linear line. */
  function setSubtype(type: GradientSubtype) {
    if (type === fill.value.type) return
    if (type === 'GRADIENT_MESH') {
      activeStopIndex.value = -1
      onUpdate({
        ...fill.value,
        type,
        meshGradient: fill.value.meshGradient ?? createMeshGradient()
      })
      return
    }
    const gradientTransform: GradientTransform = fill.value.gradientTransform ?? {
      ...DEFAULT_GRADIENT_TRANSFORM
    }
    onUpdate({
      ...fill.value,
      type,
      gradientTransform,
      gradientStops: fill.value.gradientStops?.length
        ? fill.value.gradientStops
        : [
            { position: 0, color: { ...BLACK } },
            { position: 1, color: { ...WHITE } }
          ]
    })
  }

  function selectStop(index: number) {
    activeStopIndex.value = index
  }

  function addStop() {
    const s = [...stops.value].sort((a, b) => a.position - b.position)
    const last = s.at(-1)
    const leftIndex = last ? s.findLastIndex((stop) => stop.position < last.position) : -1
    const left = leftIndex < 0 ? undefined : s.at(leftIndex)
    const right = s.at(leftIndex + 1)
    let position = last?.position === 0.5 ? 0.75 : 0.5
    const boundary = last && position < last.position ? s[0] : last
    let color = { ...(boundary?.color ?? activeColor.value) }
    if (left && right) {
      position = (left.position + right.position) / 2
      color = {
        r: (left.color.r + right.color.r) / 2,
        g: (left.color.g + right.color.g) / 2,
        b: (left.color.b + right.color.b) / 2,
        a: (left.color.a + right.color.a) / 2
      }
    }
    const added = { position, color }
    s.push(added)
    s.sort((a, b) => a.position - b.position)
    activeStopIndex.value = s.indexOf(added)
    emitStops(s)
  }

  function removeStop(index: number) {
    if (stops.value.length <= 1) return
    const next = stops.value.filter((_, i) => i !== index)
    const selected = activeStopIndex.value - Number(index < activeStopIndex.value)
    activeStopIndex.value = Math.min(selected, next.length - 1)
    emitStops(next)
  }

  function updateStopPosition(index: number, position: number) {
    const s = [...stops.value]
    s[index] = { ...s[index], position: Math.max(0, Math.min(1, position / 100)) }
    emitStops(s)
  }

  function updateStopColor(index: number, hex: string) {
    selectStop(index)
    colorModel.updateHex(hex)
  }

  function updateStopOpacity(index: number, opacity: number) {
    const s = [...stops.value]
    s[index] = {
      ...s[index],
      color: { ...s[index].color, a: Math.max(0, Math.min(1, opacity / 100)) }
    }
    emitStops(s)
  }

  function updateActiveColor(color: Color) {
    const s = [...stops.value]
    if (!s.length) return
    const idx = Math.max(0, Math.min(activeStopIndex.value, s.length - 1))
    s[idx] = { ...s[idx], color }
    emitStops(s)
  }

  const colorModel = useColorModel({
    color: activeColor,
    onUpdate: updateActiveColor
  })

  function dragStop(index: number, position: number) {
    const s = [...stops.value]
    s[index] = { ...s[index], position }
    emitStops(s)
  }

  return {
    activeStopIndex,
    stops,
    subtype,
    subtypes: SUBTYPES,
    activeColor,
    barBackground,
    setSubtype,
    selectStop,
    addStop,
    removeStop,
    updateStopPosition,
    updateStopColor,
    updateStopOpacity,
    updateActiveColor,
    dragStop
  }
}
