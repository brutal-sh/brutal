<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { computed, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'

import { createSceneGeometry, type ViewportTransform } from '@open-pencil/core/geometry'
import Matrix, { type Mat3 } from '@open-pencil/scene-graph/matrix'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import { useI18n } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { CROP_CORNERS, cropImageMatrix, type CropGesture } from '@/app/editor/image-crop/geometry'
import { useImageFill } from '@/components/fill-picker/useImageFill'
import AppButton from '@/components/ui/button/AppButton.vue'
import { floatingSurface } from '@/theme/overlay'

const { viewport } = defineProps<{ viewport: ViewportTransform }>()
const store = useEditorStore()
const { panels, common } = useI18n()
const area = useTemplateRef<HTMLDivElement>('area')
const target = store.imageCrop.target.value
const moveImage = ref(false)

const crop = computed(() => {
  void store.state.renderVersion
  return store.imageCrop.getCrop()
})
const { url } = useImageFill(() => crop.value?.fill.imageHash)
const projection = computed(() => {
  const active = crop.value
  return active && createSceneGeometry(store.graph).screenMatrix(active.node, viewport)
})
const corners = computed(() => {
  const active = crop.value
  const screen = projection.value
  return active && screen
    ? CROP_CORNERS.map(({ x, y }) =>
        Matrix.mapPoint(screen, { x: x * active.node.width, y: y * active.node.height })
      )
    : []
})
function cssMatrix([a, c, e, b, d, f]: Mat3) {
  return `matrix(${a}, ${b}, ${c}, ${d}, ${e}, ${f})`
}

const outsideCrop = computed(() => {
  const polygon = [...corners.value, corners.value[0]].map((point) =>
    point ? `${point.x}px ${point.y}px` : '0 0'
  )
  return `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${polygon.join(', ')})`
})
const sourceTransform = computed(() => {
  const active = crop.value
  const screen = projection.value
  if (!active || !screen) return undefined
  const local = cropImageMatrix(active.transform, active.node)
  if (!local) return undefined
  return cssMatrix(
    Matrix.multiply(screen, local, Matrix.scaled(1 / active.image.width, 1 / active.image.height))
  )
})
const frameStyle = computed(() => {
  const active = crop.value
  const screen = projection.value
  if (!active || !screen) return undefined
  return {
    width: `${active.node.width}px`,
    height: `${active.node.height}px`,
    borderWidth: `${2 / viewport.zoom}px`,
    transform: cssMatrix(screen)
  }
})

function close(apply: boolean, restoreFocus = true) {
  store.imageCrop.finish(apply, restoreFocus)
}

onMounted(() => area.value?.focus({ preventScroll: true }))
onUnmounted(() => {
  if (store.imageCrop.target.value === target) close(false, false)
})
watch(crop, (active) => {
  if (!active && store.imageCrop.target.value === target) close(false, false)
})
function closeOutside(event: Event) {
  if (
    store.imageCrop.target.value === target &&
    area.value &&
    event.target instanceof Node &&
    !area.value.contains(event.target)
  ) {
    close(false, false)
  }
}
useEventListener('pointerdown', closeOutside, { capture: true })
useEventListener('focusin', closeOutside)

type ActiveCrop = NonNullable<typeof crop.value>
interface PointerCrop {
  id: number
  screenToLayer: Mat3
  origin: Vector
  active: ActiveCrop
  gesture: CropGesture
  changed: boolean
}

let drag: PointerCrop | null = null

function point(event: PointerEvent, transform: Mat3) {
  const bounds = area.value?.getBoundingClientRect()
  return bounds
    ? Matrix.mapPoint(transform, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
    : null
}

function gestureFor(corner?: Vector): CropGesture {
  if (corner) return { corner }
  return moveImage.value ? 'image' : 'frame'
}

function startPointer(event: PointerEvent, corner?: Vector) {
  const active = crop.value
  const screen = projection.value
  if (!active || !screen || event.button !== 0 || drag) return
  const screenToLayer = Matrix.invert(screen)
  const origin = screenToLayer && point(event, screenToLayer)
  if (!screenToLayer || !origin) return
  if (
    !corner &&
    (origin.x < 0 || origin.y < 0 || origin.x > active.node.width || origin.y > active.node.height)
  ) {
    close(false)
    return
  }

  event.preventDefault()
  if (corner && event.currentTarget instanceof HTMLButtonElement)
    event.currentTarget.focus({ preventScroll: true })
  area.value?.setPointerCapture(event.pointerId)
  drag = {
    id: event.pointerId,
    screenToLayer,
    origin,
    active: { ...active, node: { ...active.node } },
    gesture: gestureFor(corner),
    changed: false
  }
}

function movePointer(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return
  const current = point(event, drag.screenToLayer)
  if (!current) return
  const delta = { x: current.x - drag.origin.x, y: current.y - drag.origin.y }
  if (!drag.changed && delta.x === 0 && delta.y === 0) return
  drag.changed = true
  store.imageCrop.move(drag.active, drag.gesture, delta)
}

function endPointer(event: PointerEvent, cancelled: boolean) {
  if (!drag || drag.id !== event.pointerId) return
  if (cancelled && drag.changed) store.imageCrop.move(drag.active, drag.gesture, { x: 0, y: 0 })
  else if (!cancelled) movePointer(event)
  drag = null
}

const arrows: Record<string, Vector> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 }
}

function onKeydown(event: KeyboardEvent, corner?: Vector) {
  const apply = event.key === 'Enter' && (event.target === area.value || !!corner)
  if (event.key === 'Escape' || apply) {
    event.preventDefault()
    event.stopPropagation()
    close(apply)
    return
  }
  const delta = arrows[event.key]
  const active = crop.value
  if (!delta || !active || event.metaKey || event.ctrlKey || event.altKey || drag) return
  event.preventDefault()
  event.stopPropagation()
  const step = event.shiftKey ? 10 : 1
  store.imageCrop.move(active, gestureFor(corner), { x: delta.x * step, y: delta.y * step })
}
</script>

<template>
  <div
    ref="area"
    data-test-id="image-crop-overlay"
    data-editor-input-surface
    role="group"
    :aria-label="panels.cropImage"
    tabindex="-1"
    class="absolute inset-0 z-10 touch-none outline-none"
    @contextmenu.stop.prevent
    @keydown="onKeydown($event)"
    @pointerdown="startPointer($event)"
    @pointermove="movePointer"
    @pointerup="endPointer($event, false)"
    @pointercancel="endPointer($event, true)"
    @lostpointercapture="endPointer($event, true)"
  >
    <template v-if="crop">
      <div
        v-if="url && sourceTransform"
        class="pointer-events-none absolute inset-0"
        :style="{ clipPath: outsideCrop }"
        aria-hidden="true"
      >
        <img
          :src="url"
          alt=""
          class="absolute top-0 left-0 origin-top-left max-w-none opacity-35"
          :style="{
            width: `${crop.image.width}px`,
            height: `${crop.image.height}px`,
            transform: sourceTransform
          }"
        />
      </div>
      <div
        class="pointer-events-none absolute top-0 left-0 origin-top-left border-solid border-accent"
        :style="frameStyle"
        aria-hidden="true"
      />
    </template>
    <template v-if="crop?.canReframe">
      <button
        v-for="(corner, index) in CROP_CORNERS"
        :key="index"
        type="button"
        :aria-label="panels.cropCorner({ index: index + 1 })"
        data-test-id="image-crop-handle"
        class="absolute grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded text-accent focus-visible:outline-2 focus-visible:outline-accent"
        :class="index % 2 === 0 ? 'cursor-nwse-resize' : 'cursor-nesw-resize'"
        :style="{ left: `${corners[index]?.x}px`, top: `${corners[index]?.y}px` }"
        @pointerdown.stop="startPointer($event, corner)"
        @keydown="onKeydown($event, corner)"
      >
        <span class="size-2.5 rounded-xs border-2 border-current bg-white" />
      </button>
    </template>
    <div
      :class="floatingSurface"
      class="absolute top-[calc(var(--workspace-header-inset,0px)+0.5rem)] left-12 flex max-w-[max(4rem,calc(100%-3.5rem-var(--workspace-inspector-width,0px)))] flex-wrap items-center gap-1 p-1"
      @pointerdown.stop
    >
      <AppButton
        v-if="crop?.canReframe"
        size="sm"
        :variant="moveImage ? 'soft' : 'ghost'"
        :aria-pressed="moveImage"
        data-test-id="image-crop-move-image"
        @click="moveImage = !moveImage"
      >
        {{ panels.moveCropImage }}
      </AppButton>
      <AppButton
        size="sm"
        variant="ghost"
        data-test-id="image-crop-reset"
        @click="store.imageCrop.reset()"
      >
        {{ panels.resetCrop }}
      </AppButton>
      <AppButton size="sm" variant="ghost" @click="close(false)">{{ common.cancel }}</AppButton>
      <AppButton
        size="sm"
        color="primary"
        variant="solid"
        data-test-id="image-crop-apply"
        @click="close(true)"
      >
        {{ common.apply }}
      </AppButton>
    </div>
  </div>
</template>
