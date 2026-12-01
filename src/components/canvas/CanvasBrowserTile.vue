<script setup lang="ts">
import { useElementBounding, useTimeoutFn } from '@vueuse/core'
import { computed, onScopeDispose, ref, useTemplateRef, watch } from 'vue'

import type { ViewportTransform } from '@open-pencil/core/geometry'
import { isDocumentRelativeBrowserAddress } from '@open-pencil/scene-graph/plugin-data'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import { canvasBrowserPlacement, placeLiveCanvasBrowser } from '@/app/browser-preview/canvas/layers'
import {
  CANVAS_BROWSER_HEADER_HEIGHT,
  CANVAS_BROWSER_MIN_WIDTH,
  revealCanvasBrowser
} from '@/app/browser-preview/canvas/viewport'
import { hasPreviewOverlay } from '@/app/browser-preview/dock'
import type { CanvasBrowserEscape } from '@/app/browser-preview/schema'
import { useActiveEditorStoreRef, useEditorStore } from '@/app/editor/active-store'
import { canvasOverlayObstacles } from '@/app/editor/canvas/obstacles'
import { toast } from '@/app/shell/ui'
import IconButton from '@/components/ui/button/IconButton.vue'
import Tip from '@/components/ui/overlay/Tip.vue'

import CanvasBrowserTileMenu from './CanvasBrowserTileMenu.vue'
import type { useCanvasBrowserDrag } from './useCanvasBrowserDrag'

const COMPACT_HEADER_WIDTH = 256

const { browser, canvas, view, suspended, chromeGeometry, drag, readOnly } = defineProps<{
  browser: Rect & { id: string; name: string; url: string }
  canvas: HTMLCanvasElement
  view: ViewportTransform
  suspended: boolean
  chromeGeometry: string
  drag: ReturnType<typeof useCanvasBrowserDrag>
  readOnly: boolean
}>()
const store = useEditorStore()
const activeStore = useActiveEditorStoreRef()
const lease = store.canvasBrowsers.acquire(browser.id, browser.url)
const { live, status, session, backdrop } = lease
const error = ref('')
const failed = computed(() => status.value === 'failed')
const placed = ref(false)
const attachingStill = ref(false)
const canAttachStill = computed(
  () =>
    activeStore.value === store &&
    store.state.selectedIds.size === 1 &&
    store.state.selectedIds.has(browser.id) &&
    !isDocumentRelativeBrowserAddress(browser.url) &&
    live.value &&
    placed.value &&
    status.value === 'ready' &&
    !suspended
)
const compact = computed(() => browser.width * view.zoom < COMPACT_HEADER_WIDTH)
const body = useTemplateRef<HTMLElement>('body')
const canvasBounds = useElementBounding(() => canvas)
const browserBounds = useElementBounding(body)
const style = computed(() => ({
  left: `${browser.x * view.zoom + view.panX}px`,
  top: `${browser.y * view.zoom + view.panY}px`,
  width: `${browser.width * view.zoom}px`,
  height: `${browser.height * view.zoom}px`
}))
function placementAfterReveal() {
  const visibleBody = live.value && !suspended && !hasPreviewOverlay() ? body.value : null
  if (!visibleBody) return null
  const placement = canvasBrowserPlacement(
    visibleBody.getBoundingClientRect(),
    canvas.getBoundingClientRect(),
    {
      width: browser.width,
      height: browser.height - CANVAS_BROWSER_HEADER_HEIGHT / view.zoom
    },
    canvasOverlayObstacles(canvas)
  )
  if (
    canvasBounds.width.value > 0 &&
    canvasBounds.height.value > 0 &&
    lease.takeInitialWorktreeReveal() &&
    !placement &&
    store.state.selectedIds.has(browser.id) &&
    bringBrowserIntoView()
  ) {
    // Let the viewport watcher reschedule with the new canvas transform.
    return undefined
  }
  return placement
}

let frame = 0
let requested = 0
let running = false
let disposed = false
let pickerAfterMenu = false
let stillRevision = 0
watch([canAttachStill, () => store.state.currentPageId], () => stillRevision++, { flush: 'sync' })

async function attachBrowserStill() {
  if (!canAttachStill.value || attachingStill.value || hasPreviewOverlay() || !lease.isCurrent())
    return
  const revision = stillRevision
  const name = `${browser.name || 'Browser'}.png`
  const isCurrent = () =>
    !disposed &&
    lease.isCurrent() &&
    revision === stillRevision &&
    canAttachStill.value &&
    !hasPreviewOverlay()
  attachingStill.value = true
  try {
    const attached = await store.chatDraft.addCapturedImage(
      async () => new File([await session.captureFrame()], name, { type: 'image/png' }),
      isCurrent,
      toast.error
    )
    if (attached && isCurrent()) toast.info('Browser still attached to Chat.')
  } finally {
    attachingStill.value = false
  }
}

function handleBrowserEscape(event: CanvasBrowserEscape) {
  if (event.kind === 'picker-cancelled') {
    drag.cancelled(browser.id, event.token)
  } else if (placed.value && !suspended && document.hasFocus() && !hasPreviewOverlay()) {
    canvas.focus({ preventScroll: true })
  }
}

function openLinkOnCanvas(url: string) {
  if (placed.value && !suspended && lease.isCurrent() && !hasPreviewOverlay())
    placeLiveCanvasBrowser(store, url)
}

function scheduleSync() {
  if (disposed || running || frame) return
  frame = requestAnimationFrame(async () => {
    frame = 0
    running = true
    const revision = requested
    try {
      const placement = placementAfterReveal()
      if (placement === undefined) return
      if (!placement) drag.stop(browser.id)
      if (placement) await lease.listen(handleBrowserEscape, openLinkOnCanvas)
      if (!lease.isCurrent()) return
      await session.sync(placement)
      if (lease.isCurrent() && revision === requested) {
        const wasPlaced = placed.value
        placed.value = placement !== null
        error.value = ''
        if (wasPlaced && !placement) refreshParkedStill()
        if (pickerAfterMenu && !suspended && !hasPreviewOverlay()) {
          pickerAfterMenu = false
          if (placement && !failed.value && !readOnly) togglePicker()
        }
      }
    } catch (reason) {
      if (!disposed) {
        pickerAfterMenu = false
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
  { flush: 'post', immediate: true }
)

function refreshParkedStill() {
  if (status.value !== 'ready') return
  void backdrop
    .prepare(
      () => lease.isCurrent() && !placed.value && status.value === 'ready',
      () => session.captureFrame(true)
    )
    .catch(() => undefined)
}

const STILL_DELAY_MS = 250
const still = useTimeoutFn(
  () => {
    const revision = requested
    void backdrop
      .prepare(
        () =>
          lease.isCurrent() && placed.value && revision === requested && status.value === 'ready'
      )
      .catch(() => undefined)
  },
  STILL_DELAY_MS,
  { immediate: false }
)
watch([placed, status, () => browser.width, () => browser.height], () => {
  if (placed.value && status.value === 'ready') still.start()
  else still.stop()
})
watch(failed, (isFailed) => {
  if (isFailed) drag.stop(browser.id)
})

function togglePicker() {
  void drag.toggle(browser.id, session, () => body.value?.getBoundingClientRect())
}

function setPickerFromMenu(armed: boolean) {
  pickerAfterMenu = armed
  if (!armed) {
    drag.stop(browser.id)
    return
  }
  // Start only once the editor has put the native guest back on the canvas.
  requested++
  scheduleSync()
}

function navigate(action: 'back' | 'forward' | 'reload') {
  stillRevision++
  pickerAfterMenu = false
  drag.stop(browser.id)
  error.value = ''
  void session.action(action).catch((reason: unknown) => {
    error.value = String(reason)
  })
}

function bringBrowserIntoView() {
  const box = canvas.getBoundingClientRect()
  const x = Math.max(0, -box.left)
  const y = Math.max(0, -box.top)
  const next = revealCanvasBrowser(
    browser,
    view,
    {
      x,
      y,
      width: Math.min(window.innerWidth, box.right) - box.left - x,
      height: Math.min(window.innerHeight, box.bottom) - box.top - y
    },
    canvasOverlayObstacles(canvas)
  )
  if (!next) return false
  // The dock can resize the active canvas before the renderer reports its new viewport.
  const { clientWidth, clientHeight } = canvas
  store.setViewportSize(clientWidth, clientHeight)
  store.centerOn(
    (clientWidth / 2 - next.panX) / next.zoom,
    (clientHeight / 2 - next.panY) / next.zoom,
    next.zoom
  )
  return true
}

function toggleBrowser() {
  pickerAfterMenu = false
  if (!live.value) bringBrowserIntoView()
  lease.takeInitialWorktreeReveal()
  live.value = !live.value
}

onScopeDispose(() => {
  disposed = true
  cancelAnimationFrame(frame)
  drag.stop(browser.id)
  lease.release()
})
</script>

<template>
  <div
    v-if="
      browser.width * view.zoom >= CANVAS_BROWSER_MIN_WIDTH &&
      browser.height * view.zoom > CANVAS_BROWSER_HEADER_HEIGHT
    "
    class="pointer-events-none absolute overflow-hidden rounded-md border border-island-border"
    :style="style"
  >
    <div
      class="pointer-events-auto flex items-center gap-1 bg-panel px-2 data-[compact=true]:px-1"
      :data-compact="compact"
      :style="{ height: `${CANVAS_BROWSER_HEADER_HEIGHT}px` }"
    >
      <Tip :label="compact ? `${browser.name} (${browser.url})` : browser.url">
        <span class="min-w-0 flex-1 truncate text-xs">{{ browser.name }}</span>
      </Tip>
      <CanvasBrowserTileMenu
        v-if="compact && live"
        :name="browser.name"
        :placed="placed"
        :failed="failed"
        :picking="drag.activeId.value === browser.id"
        :picker-disabled="readOnly || failed"
        @reveal="bringBrowserIntoView"
        @navigate="navigate"
        @picker="setPickerFromMenu"
      />
      <IconButton
        v-if="!compact && live && !placed && !suspended"
        label="Bring browser into view"
        size="sm"
        @click="bringBrowserIntoView"
      >
        <icon-lucide-scan class="size-3.5" />
      </IconButton>
      <template v-if="!compact && live && placed">
        <IconButton
          label="Drag an element to the canvas"
          size="sm"
          toggle
          :active="drag.activeId.value === browser.id"
          :disabled="readOnly || failed"
          @click="togglePicker"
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
      <IconButton
        v-if="canAttachStill"
        label="Attach browser still to Chat"
        size="sm"
        :disabled="attachingStill"
        @click="attachBrowserStill"
      >
        <icon-lucide-image-plus class="size-3.5" />
      </IconButton>
      <IconButton
        v-if="compact"
        :label="live ? 'Pause' : 'Open browser'"
        class="shrink-0"
        @click="toggleBrowser"
      >
        <icon-lucide-pause v-if="live" class="size-3.5" />
        <icon-lucide-play v-else class="size-3.5" />
      </IconButton>
      <button
        v-else
        type="button"
        class="shrink-0 rounded px-2 py-0.5 text-xs hover:bg-accent"
        @click="toggleBrowser"
      >
        {{ live ? 'Pause' : 'Open browser' }}
      </button>
    </div>
    <div
      ref="body"
      class="absolute inset-x-0 bottom-0"
      :style="{ top: `${CANVAS_BROWSER_HEADER_HEIGHT}px` }"
    >
      <img
        v-if="!placed && backdrop.src.value"
        :src="backdrop.src.value"
        alt=""
        draggable="false"
        class="absolute inset-0 size-full object-fill"
      />
      <p v-if="error" role="status" class="m-2 text-xs text-muted">{{ error }}</p>
    </div>
  </div>
</template>
