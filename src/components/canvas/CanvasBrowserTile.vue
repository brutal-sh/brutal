<script setup lang="ts">
import { useElementBounding } from '@vueuse/core'
import { computed, onScopeDispose, ref, useTemplateRef, watch } from 'vue'

import type { ViewportTransform } from '@open-pencil/core/geometry'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import {
  CANVAS_BROWSER_HEADER_HEIGHT,
  canvasBrowserPlacement,
  createCanvasBrowserSession
} from '@/app/browser-preview/canvas-layers'
import { canvasOverlayObstacles } from '@/app/editor/canvas/obstacles'
import IconButton from '@/components/ui/button/IconButton.vue'

import type { useCanvasBrowserDrag } from './useCanvasBrowserDrag'

const { browser, canvas, view, suspended, chromeGeometry, drag, readOnly } = defineProps<{
  browser: Rect & { id: string; name: string; url: string }
  canvas: HTMLCanvasElement
  view: ViewportTransform
  suspended: boolean
  chromeGeometry: string
  drag: ReturnType<typeof useCanvasBrowserDrag>
  readOnly: boolean
}>()
const live = ref(false)
const error = ref('')
const failed = ref(false)
const placed = ref(false)
const body = useTemplateRef<HTMLElement>('body')
const canvasBounds = useElementBounding(() => canvas)
const browserBounds = useElementBounding(body)
const session = createCanvasBrowserSession(browser.url)
const style = computed(() => ({
  left: `${browser.x * view.zoom + view.panX}px`,
  top: `${browser.y * view.zoom + view.panY}px`,
  width: `${browser.width * view.zoom}px`,
  height: `${browser.height * view.zoom}px`
}))
function currentPlacement() {
  if (!live.value || suspended || !body.value) return null
  return canvasBrowserPlacement(
    body.value.getBoundingClientRect(),
    canvas.getBoundingClientRect(),
    {
      width: browser.width,
      height: browser.height - CANVAS_BROWSER_HEADER_HEIGHT / view.zoom
    },
    canvasOverlayObstacles(canvas)
  )
}

let frame = 0
let requested = 0
let running = false
let disposed = false
let listening: ReturnType<typeof session.onFailure> | undefined

function scheduleSync() {
  if (disposed || running || frame) return
  frame = requestAnimationFrame(async () => {
    frame = 0
    running = true
    const revision = requested
    const placement = currentPlacement()
    if (!placement) drag.stop(browser.id)
    try {
      if (placement) {
        listening ??= session
          .onFailure((status) => {
            failed.value = status
            if (status) drag.stop(browser.id)
          })
          .catch((reason: unknown) => {
            listening = undefined
            throw reason
          })
        await listening
      }
      await session.sync(placement)
      if (!disposed && revision === requested) {
        placed.value = placement !== null
        error.value = ''
      }
    } catch (reason) {
      if (!disposed) {
        placed.value = false
        error.value = String(reason)
      }
    } finally {
      running = false
      if (revision !== requested) scheduleSync()
    }
  })
}

watch(
  [
    live,
    () => suspended,
    () => chromeGeometry,
    style,
    body,
    canvasBounds.x,
    canvasBounds.y,
    canvasBounds.width,
    canvasBounds.height,
    browserBounds.x,
    browserBounds.y,
    browserBounds.width,
    browserBounds.height
  ],
  () => {
    requested++
    scheduleSync()
  },
  { flush: 'post' }
)

function navigate(action: 'back' | 'forward' | 'reload') {
  drag.stop(browser.id)
  error.value = ''
  void session.action(action).catch((reason: unknown) => {
    error.value = String(reason)
  })
}

onScopeDispose(() => {
  disposed = true
  cancelAnimationFrame(frame)
  drag.stop(browser.id)
  void listening?.then((unlisten) => unlisten()).catch(() => undefined)
  void session.dispose().catch((reason: unknown) => console.warn('[Canvas browser]', reason))
})
</script>

<template>
  <div
    v-if="
      browser.width * view.zoom >= 120 && browser.height * view.zoom > CANVAS_BROWSER_HEADER_HEIGHT
    "
    class="pointer-events-none absolute overflow-hidden rounded-md border border-island-border"
    :style="style"
  >
    <div
      class="pointer-events-auto flex items-center gap-1 bg-panel px-2"
      :style="{ height: `${CANVAS_BROWSER_HEADER_HEIGHT}px` }"
    >
      <span class="min-w-0 flex-1 truncate text-xs" :title="browser.url">{{ browser.name }}</span>
      <template v-if="live && placed">
        <IconButton
          label="Drag an element to the canvas"
          size="sm"
          toggle
          :active="drag.activeId.value === browser.id"
          :disabled="readOnly || failed"
          @click="drag.toggle(browser.id, session, () => body?.getBoundingClientRect())"
        >
          <icon-lucide-mouse-pointer-square-dashed class="size-3.5" />
        </IconButton>
        <IconButton label="Go back" size="sm" @click="navigate('back')">
          <icon-lucide-arrow-left class="size-3.5" />
        </IconButton>
        <IconButton label="Go forward" size="sm" @click="navigate('forward')">
          <icon-lucide-arrow-right class="size-3.5" />
        </IconButton>
        <button
          v-if="failed"
          type="button"
          class="shrink-0 rounded px-2 py-0.5 text-xs text-error hover:bg-accent"
          aria-label="Retry failed browser page"
          @click="navigate('reload')"
        >
          Retry
        </button>
        <IconButton v-else label="Reload browser" size="sm" @click="navigate('reload')">
          <icon-lucide-rotate-cw class="size-3.5" />
        </IconButton>
      </template>
      <button
        type="button"
        class="shrink-0 rounded px-2 py-0.5 text-xs hover:bg-accent"
        @click="live = !live"
      >
        {{ live ? 'Pause' : 'Open browser' }}
      </button>
    </div>
    <div
      ref="body"
      class="absolute inset-x-0 bottom-0"
      :style="{ top: `${CANVAS_BROWSER_HEADER_HEIGHT}px` }"
    >
      <p v-if="error" role="status" class="m-2 text-xs text-muted">{{ error }}</p>
    </div>
  </div>
</template>
