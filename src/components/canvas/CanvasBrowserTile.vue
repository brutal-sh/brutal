<script setup lang="ts">
import { useElementBounding, useTimeoutFn } from '@vueuse/core'
import { isEqual } from 'es-toolkit'
import {
  computed,
  inject,
  nextTick,
  onScopeDispose,
  ref,
  shallowRef,
  useTemplateRef,
  watch
} from 'vue'

import type { ViewportTransform } from '@open-pencil/core/geometry'
import { isDocumentRelativeBrowserAddress } from '@open-pencil/scene-graph/plugin-data'
import type { Rect } from '@open-pencil/scene-graph/primitives'
import { useViewportKind } from '@open-pencil/vue/editor/viewport-kind'

import { shouldSubmitBrowserAddress } from '@/app/browser-preview/address-input'
import {
  canvasBrowserPlacement,
  placeLiveCanvasBrowser,
  type CanvasBrowserPlacement
} from '@/app/browser-preview/canvas/layers'
import { presentBrowsers } from '@/app/browser-preview/canvas/presentation'
import {
  CANVAS_BROWSER_HEADER_HEIGHT,
  CANVAS_BROWSER_MIN_WIDTH,
  revealCanvasBrowser,
  visibleCanvasBrowserBounds
} from '@/app/browser-preview/canvas/viewport'
import { openCanvasBrowserSidebarKey } from '@/app/browser-preview/context'
import { hasPreviewOverlay, previewDockViewport } from '@/app/browser-preview/dock'
import {
  previewInputURL,
  type CanvasBrowserInput,
  type PreviewPreset
} from '@/app/browser-preview/schema'
import { useActiveEditorStoreRef, useEditorStore } from '@/app/editor/active-store'
import { canvasOverlayObstacles, canvasViewportRect } from '@/app/editor/canvas/obstacles'
import { appPreferences } from '@/app/settings/preferences/store'
import { toast } from '@/app/shell/ui'
import AppButton from '@/components/ui/button/AppButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import Tip from '@/components/ui/overlay/Tip.vue'

import CanvasBrowserPresentationView from './CanvasBrowserPresentationView.vue'
import CanvasBrowserTileMenu from './CanvasBrowserTileMenu.vue'
import type { useCanvasBrowserDrag } from './useCanvasBrowserDrag'
import { useCanvasBrowserFocusParking } from './useCanvasBrowserFocusParking'

// Preserve full button targets when the expanded header exposes optional actions.
const COMPACT_HEADER_WIDTH = 336
const CONTEXT_ACTION_HEADER_WIDTH = 112
const BOTH_CONTEXT_ACTIONS_HEADER_WIDTH = 132
const TILE_BORDER_WIDTH = 1
const REVEAL_BUTTON_WIDTH = 32

const {
  browser,
  canvas,
  view,
  suspended,
  chromeGeometry,
  drag,
  readOnly,
  presentationTarget,
  presentationSuspended
} = defineProps<{
  browser: Rect & { id: string; name: string; url: string }
  canvas: HTMLCanvasElement
  view: ViewportTransform
  suspended: boolean
  chromeGeometry: { viewport: Rect; obstacles: Rect[]; notifications: Rect[] }
  drag: ReturnType<typeof useCanvasBrowserDrag>
  readOnly: boolean
  presentationTarget?: HTMLElement
  presentationSuspended: boolean
}>()
const emit = defineEmits<{ stopPresentation: [] }>()
const store = useEditorStore()
const activeStore = useActiveEditorStoreRef()
const lease = store.canvasBrowsers.acquire(browser.id, browser.url)
const { live, status, session, backdrop, permissionError } = lease
const { focusedId } = store.canvasBrowsers
const openSidebar = inject(openCanvasBrowserSidebarKey, undefined)
const { isMobile } = useViewportKind()
const docked = computed(() => store.canvasBrowsers.sidebar.value?.id === browser.id)
const ownsPlacement = () => lease.isCurrent() && !docked.value
const canOpenSidebar = computed(() => !!openSidebar && !isMobile.value && !docked.value)
const error = ref('')
const failed = computed(() => status.value === 'failed')
const appliedPlacement = shallowRef<CanvasBrowserPlacement | null>(null)
const placed = computed(() => appliedPlacement.value !== null)
const attachingStill = ref(false)
const canAttachStill = computed(
  () =>
    activeStore.value === store &&
    !docked.value &&
    store.state.selectedIds.size === 1 &&
    store.state.selectedIds.has(browser.id) &&
    !isDocumentRelativeBrowserAddress(browser.url) &&
    live.value &&
    placed.value &&
    status.value === 'ready' &&
    !suspended
)
const tileBounds = computed(() => ({
  x: browser.x * view.zoom + view.panX,
  y: browser.y * view.zoom + view.panY,
  width: browser.width * view.zoom,
  height: browser.height * view.zoom
}))
const headerBounds = computed(() => {
  const { x, y, width } = tileBounds.value
  return visibleCanvasBrowserBounds(
    {
      x: x + TILE_BORDER_WIDTH,
      y: y + TILE_BORDER_WIDTH,
      width: width - 2 * TILE_BORDER_WIDTH,
      height: CANVAS_BROWSER_HEADER_HEIGHT
    },
    chromeGeometry.viewport,
    chromeGeometry.obstacles,
    CANVAS_BROWSER_HEADER_HEIGHT
  )
})
const headerWidth = computed(() => headerBounds.value?.width ?? 0)
const compact = computed(() => headerWidth.value < COMPACT_HEADER_WIDTH - 2 * TILE_BORDER_WIDTH)
const roomForContextAction = computed(
  () => headerWidth.value >= CONTEXT_ACTION_HEADER_WIDTH - 2 * TILE_BORDER_WIDTH
)
const revealOnly = computed(
  () => headerWidth.value < CANVAS_BROWSER_MIN_WIDTH - 2 * TILE_BORDER_WIDTH
)
const headerStyle = computed(() => ({
  height: `${CANVAS_BROWSER_HEADER_HEIGHT}px`,
  width: `${headerWidth.value}px`,
  marginLeft: `${(headerBounds.value?.x ?? tileBounds.value.x) - tileBounds.value.x - TILE_BORDER_WIDTH}px`
}))
const body = useTemplateRef<HTMLElement>('body')
const presentationBody = useTemplateRef<HTMLElement>('presentationBody')
const presentationBounds = useElementBounding(presentationBody)
const preset = ref<PreviewPreset['value']>('desktop')
const local = computed(() => isDocumentRelativeBrowserAddress(browser.url))
const addressDraft = ref<string | number>(browser.url)
const editingAddress = ref(false)
const addressField = useTemplateRef<InstanceType<typeof AppInput>>('addressField')
const hoveringTitle = ref(false)
const titleAddress = ref(browser.url)
watch(
  [hoveringTitle, () => browser.url, status, placed, docked, activeStore],
  async ([hovering, startURL, , visible, inSidebar, owner], _, onCleanup) => {
    titleAddress.value = startURL
    // Read the native location only for the tile whose title is being inspected.
    if (!hovering || !visible || inSidebar || owner !== store || !lease.isCurrent()) return
    let current = true
    onCleanup(() => {
      current = false
    })
    const url = await session.location().catch(() => undefined)
    if (current && url && lease.isCurrent()) titleAddress.value = url
  }
)
const { parked: parkedAfterFocusSwitch, reset: resetFocusParking } = useCanvasBrowserFocusParking(
  browser.id,
  focusedId,
  () =>
    activeStore.value === store &&
    live.value &&
    placed.value &&
    !docked.value &&
    // Visible worktrees need to paint local dev-server updates even when a sibling has focus.
    !session.worktree &&
    !presentationTarget &&
    !suspended &&
    status.value === 'ready' &&
    drag.activeId.value !== browser.id &&
    !editingAddress.value
)
let openedLocalForPresentation = false
watch(
  () => presentationTarget,
  (target, previousTarget) => {
    if (!target && previousTarget) {
      if (openedLocalForPresentation) live.value = false
      openedLocalForPresentation = false
      preset.value = 'desktop'
    }
  }
)
const canvasBounds = useElementBounding(() => canvas)
const browserBounds = useElementBounding(body)
const canReveal = computed(
  () =>
    !docked.value &&
    live.value &&
    !parkedAfterFocusSwitch.value &&
    (!placed.value || !!appliedPlacement.value?.clip) &&
    !suspended
)
const revealFromLeadingEdge = computed(() => {
  const clip = appliedPlacement.value?.clip
  const right = clip ? clip.x + clip.width : Math.min(canvasBounds.right.value, window.innerWidth)
  return browserBounds.right.value > right
})
const showInlineReveal = computed(
  () =>
    canReveal.value &&
    roomForContextAction.value &&
    (!compact.value ||
      (revealFromLeadingEdge.value &&
        (!canAttachStill.value || headerWidth.value >= BOTH_CONTEXT_ACTIONS_HEADER_WIDTH)))
)
const style = computed(() => ({
  left: `${tileBounds.value.x}px`,
  top: `${tileBounds.value.y}px`,
  width: `${tileBounds.value.width}px`,
  height: `${tileBounds.value.height}px`
}))
function presentationPlacement() {
  const body = presentationBody.value
  if (
    !body ||
    presentationSuspended ||
    hasPreviewOverlay('browser-presentation') ||
    (local.value && !live.value)
  )
    return null
  const placement = previewDockViewport({
    rect: body.getBoundingClientRect(),
    preset: preset.value,
    windowWidth: window.innerWidth,
    windowHeight: window.innerHeight,
    zoom: 1
  })
  return avoidNotificationOverlap(
    placement && { bounds: placement.bounds, viewport: placement.viewport }
  )
}

function avoidNotificationOverlap(placement: CanvasBrowserPlacement | null) {
  if (!placement || !chromeGeometry.notifications.length) return placement
  const exposed = placement.clip ?? placement.bounds
  const clip = visibleCanvasBrowserBounds(placement.bounds, exposed, chromeGeometry.notifications)
  if (!clip) return null
  return isEqual(clip, exposed) ? placement : { ...placement, clip }
}

function placementAfterReveal() {
  if (docked.value) {
    appliedPlacement.value = null
    return undefined
  }
  if (presentationTarget) return presentationPlacement()
  const showBrowser = live.value && !suspended && !hasPreviewOverlay()
  if (showBrowser && parkedAfterFocusSwitch.value) return 'offscreen'
  const visibleBody = showBrowser ? body.value : null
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
    visibleBody &&
    canvasBounds.width.value > 0 &&
    canvasBounds.height.value > 0 &&
    lease.takeInitialWorktreeReveal() &&
    appPreferences.value.browser.autoFrameOnOpen &&
    (!placement || placement === 'offscreen' || placement.clip) &&
    store.state.selectedIds.has(browser.id) &&
    bringBrowserIntoView()
  ) {
    // Let the viewport watcher reschedule with the new canvas transform.
    return undefined
  }
  return placement === 'offscreen' ? placement : avoidNotificationOverlap(placement)
}

let frame = 0
let requested = 0
let running = false
let disposed = false
let pickerAfterMenu = false
let pendingBrowserFocus: AbortController | null = null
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
    await store.chatDraft.addCapturedImage(
      async () => new File([await session.captureFrame('attachment')], name, { type: 'image/png' }),
      isCurrent,
      toast.error
    )
  } finally {
    attachingStill.value = false
  }
}

watch(live, (opened) => {
  if (opened) return
  cancelPendingBrowserFocus()
  resetFocusParking()
})

watch(docked, (opened) => {
  // The sidebar already made this browser live. Return it without a second wake.
  if (!opened) return
  cancelPendingBrowserFocus()
  resetFocusParking()
})

function cancelPendingBrowserFocus() {
  pendingBrowserFocus?.abort()
  pendingBrowserFocus = null
}

function wakeParkedBrowser() {
  if (!parkedAfterFocusSwitch.value) return
  autoFrameBrowserClick()
  cancelPendingBrowserFocus()
  pendingBrowserFocus = new AbortController()
  const options = { capture: true, signal: pendingBrowserFocus.signal }
  // An interaction after Resume takes priority over the delayed native focus transfer.
  document.addEventListener('focusin', cancelPendingBrowserFocus, options)
  document.addEventListener('pointerdown', cancelPendingBrowserFocus, options)
  window.addEventListener('blur', cancelPendingBrowserFocus, { signal: options.signal })
  focusedId.value = browser.id
  resetFocusParking()
}

function autoFrameBrowserClick() {
  if (
    appPreferences.value.browser.autoFrameOnOpen &&
    !drag.activeId.value &&
    !hasPreviewOverlay()
  )
    bringBrowserIntoView()
}

function handleBrowserInput(event: CanvasBrowserInput) {
  const canInteract = () =>
    !disposed &&
    ownsPlacement() &&
    placed.value &&
    !suspended &&
    !presentationTarget &&
    activeStore.value === store
  if (event.kind === 'focused') {
    if (canInteract()) focusedId.value = browser.id
    return
  }
  if (event.kind === 'clicked') {
    // Let the page receive mouse-up before moving its native view.
    requestAnimationFrame(() => {
      if (canInteract()) autoFrameBrowserClick()
    })
    return
  }
  if (event.kind === 'picker-cancelled') {
    drag.cancelled(browser.id, event.token)
    return
  }
  if (docked.value) return
  if (presentationTarget) {
    if (!presentationSuspended && placed.value) emit('stopPresentation')
  } else if (placed.value && !suspended && document.hasFocus() && !hasPreviewOverlay()) {
    canvas.focus({ preventScroll: true })
  }
}

function openLinkOnCanvas(url: string) {
  if ((docked.value || placed.value) && !suspended && lease.isCurrent() && !hasPreviewOverlay())
    placeLiveCanvasBrowser(store, url)
}

async function applyPlacement(placement: CanvasBrowserPlacement | null) {
  const wasPlaced = placed.value
  appliedPlacement.value = placement
  error.value = ''
  if (wasPlaced && !placement) refreshParkedStill()
  if (placement && pendingBrowserFocus) {
    cancelPendingBrowserFocus()
    if (
      !presentationTarget &&
      !failed.value &&
      activeStore.value === store &&
      focusedId.value === browser.id
    )
      await session.action('focus')
  }
  if (pickerAfterMenu && !presentationTarget && !suspended && !hasPreviewOverlay()) {
    pickerAfterMenu = false
    if (placement && !failed.value && !readOnly) togglePicker()
  }
}

function scheduleSync() {
  if (disposed || running || frame) return
  frame = requestAnimationFrame(async () => {
    frame = 0
    running = true
    const revision = requested
    try {
      const position = placementAfterReveal()
      if (position === undefined) return
      const placement = position === 'offscreen' ? null : position
      if (!placement) drag.stop(browser.id)
      if (placement) await lease.listen(handleBrowserInput, openLinkOnCanvas)
      if (!ownsPlacement()) return
      await session.sync(position)
      if (ownsPlacement() && revision === requested) await applyPlacement(placement)
    } catch (reason) {
      if (!disposed) {
        cancelPendingBrowserFocus()
        pickerAfterMenu = false
        appliedPlacement.value = null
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
    parkedAfterFocusSwitch,
    docked,
    () => suspended,
    () => chromeGeometry,
    style,
    body,
    () => presentationTarget,
    () => presentationSuspended,
    presentationBody,
    presentationBounds.x,
    presentationBounds.y,
    presentationBounds.width,
    presentationBounds.height,
    preset,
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
  if (docked.value || status.value !== 'ready') return
  const frame = backdrop.src.value ? 'parked' : 'parked-fallback'
  void backdrop
    .prepare(
      () => lease.isCurrent() && !docked.value && !placed.value && status.value === 'ready',
      () => session.captureFrame(frame)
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
          lease.isCurrent() &&
          !docked.value &&
          placed.value &&
          revision === requested &&
          status.value === 'ready'
      )
      .catch(() => undefined)
  },
  STILL_DELAY_MS,
  { immediate: false }
)
watch([placed, status, () => browser.width, () => browser.height, () => presentationTarget], () => {
  if (!presentationTarget && placed.value && status.value === 'ready') still.start()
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

async function editBrowserAddress() {
  if (local.value || docked.value || !live.value || disposed) return
  pickerAfterMenu = false
  drag.stop(browser.id)
  let url = browser.url
  try {
    url = (await session.location()) ?? url
  } catch (reason) {
    if (!disposed) console.warn('[Canvas browser] Could not read the address', reason)
  }
  if (disposed || docked.value || !lease.isCurrent()) return
  addressDraft.value = url
  editingAddress.value = true
  await nextTick()
  addressField.value?.focus({ preventScroll: true })
  addressField.value?.select()
}

function finishAddressEdit() {
  editingAddress.value = false
  canvas.focus({ preventScroll: true })
}

async function submitBrowserAddress(event: KeyboardEvent) {
  if (!shouldSubmitBrowserAddress(event)) return
  event.preventDefault()
  event.stopPropagation()
  const address = String(addressDraft.value).trim()
  if (!address) {
    finishAddressEdit()
    return
  }
  try {
    const target = previewInputURL(address, appPreferences.value.browser.searchEngine)
    if (disposed || docked.value || !lease.isCurrent()) return
    stillRevision++
    finishAddressEdit()
    error.value = ''
    await session.navigate(target)
  } catch (reason) {
    if (!disposed && lease.isCurrent()) {
      toast.error(reason instanceof Error ? reason.message : String(reason))
    }
  }
}

function bringBrowserIntoView() {
  // The pane preserves its center when a dock closes. Apply that resize before framing.
  const { clientWidth, clientHeight } = canvas
  store.setViewportSize(clientWidth, clientHeight)
  store.resizePane(store.activePaneId.value, clientWidth, clientHeight, store.pan)
  const next = revealCanvasBrowser(
    browser,
    store.state,
    canvasViewportRect(canvas),
    canvasOverlayObstacles(canvas)
  )
  if (!next) return false
  store.centerOn(
    (clientWidth / 2 - next.panX) / next.zoom,
    (clientHeight / 2 - next.panY) / next.zoom,
    next.zoom
  )
  return true
}

function revealFromHeader() {
  if (bringBrowserIntoView()) canvas.focus({ preventScroll: true })
}

function openBrowserInSidebar() {
  pickerAfterMenu = false
  drag.stop(browser.id)
  openSidebar?.(browser.id)
}

function toggleBrowser() {
  pickerAfterMenu = false
  if (!live.value && appPreferences.value.browser.autoFrameOnOpen) bringBrowserIntoView()
  lease.takeInitialWorktreeReveal()
  live.value = !live.value
}

function presentBrowser() {
  store.select([browser.id])
  presentBrowsers(store)
}

function openPresentationHTML() {
  openedLocalForPresentation = true
  live.value = true
}

onScopeDispose(() => {
  disposed = true
  cancelPendingBrowserFocus()
  cancelAnimationFrame(frame)
  drag.stop(browser.id)
  lease.release()
})
</script>

<template>
  <Teleport v-if="presentationTarget" :to="presentationTarget">
    <CanvasBrowserPresentationView
      v-model:preset="preset"
      :name="browser.name"
      :url="browser.url"
      :session="session"
      :status="status"
      :placed="placed"
      :error="permissionError || error"
      @navigate="navigate"
    >
      <div
        ref="presentationBody"
        class="relative flex min-h-0 flex-1 items-center justify-center bg-canvas"
        :aria-busy="status === 'loading' && (!local || live)"
      >
        <AppButton v-if="local && !live" size="sm" @click="openPresentationHTML">
          Open local HTML
        </AppButton>
      </div>
    </CanvasBrowserPresentationView>
  </Teleport>
  <div
    v-else-if="
      browser.width * view.zoom >= CANVAS_BROWSER_MIN_WIDTH &&
      browser.height * view.zoom > CANVAS_BROWSER_HEADER_HEIGHT
    "
    class="pointer-events-none absolute overflow-hidden rounded-md border border-island-border"
    :style="style"
  >
    <div
      v-if="headerWidth >= REVEAL_BUTTON_WIDTH"
      class="pointer-events-auto flex items-center gap-1 bg-panel px-2 data-[compact=true]:px-1 [&_[data-slot=icon-button]]:shrink-0"
      :data-compact="compact"
      :style="headerStyle"
    >
      <IconButton
        v-if="revealOnly && !docked"
        label="Bring browser into view"
        size="sm"
        @click="revealFromHeader"
      >
        <icon-lucide-scan class="size-3.5" />
      </IconButton>
      <div
        v-else-if="editingAddress"
        class="min-w-0 flex-1"
        data-editor-input-surface
        @keydown.esc.stop.prevent="finishAddressEdit"
      >
        <AppInput
          ref="addressField"
          v-model="addressDraft"
          :aria-label="`Address for ${browser.name}`"
          class="w-full"
          autocapitalize="off"
          spellcheck="false"
          @blur="editingAddress = false"
          @enter="submitBrowserAddress"
        />
      </div>
      <template v-else-if="!revealOnly">
        <Tip :label="compact ? `${browser.name} (${titleAddress})` : titleAddress">
          <span
            class="min-w-0 flex-1 truncate text-xs"
            @pointerenter="hoveringTitle = true"
            @pointerleave="hoveringTitle = false"
            @dblclick="presentBrowser"
            >{{ browser.name }}</span
          >
        </Tip>
        <IconButton
          v-if="showInlineReveal"
          label="Bring browser into view"
          size="sm"
          :class="{ '-order-1': revealFromLeadingEdge }"
          @click="revealFromHeader"
        >
          <icon-lucide-scan class="size-3.5" />
        </IconButton>
        <template v-if="!compact && !docked && live && placed">
          <IconButton
            v-if="!local"
            label="Edit browser address"
            size="sm"
            @click="editBrowserAddress"
          >
            <icon-lucide-search class="size-3.5" />
          </IconButton>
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
          v-if="!compact && canOpenSidebar"
          label="Open in sidebar"
          size="sm"
          @click="openBrowserInSidebar"
        >
          <icon-lucide-panel-right-open class="size-3.5" />
        </IconButton>
        <span v-if="docked" class="shrink-0 text-xs text-muted">In sidebar</span>
        <IconButton
          v-if="canAttachStill && roomForContextAction"
          label="Attach browser still to Chat"
          size="sm"
          :disabled="attachingStill"
          @click="attachBrowserStill"
        >
          <icon-lucide-image-plus class="size-3.5" />
        </IconButton>
        <CanvasBrowserTileMenu
          v-if="compact && !docked && (live || canOpenSidebar)"
          :name="browser.name"
          :placed="placed"
          :can-reveal="canReveal"
          :sidebar-available="canOpenSidebar"
          :address-editable="!local"
          @open-sidebar="openBrowserInSidebar"
          @present="presentBrowser"
          @edit-address="editBrowserAddress"
          :failed="failed"
          :picking="drag.activeId.value === browser.id"
          :picker-disabled="readOnly || failed"
          @reveal="bringBrowserIntoView"
          @navigate="navigate"
          @picker="setPickerFromMenu"
        />
        <IconButton
          v-if="compact && !docked"
          :label="live ? 'Pause' : 'Open browser'"
          class="shrink-0"
          @click="toggleBrowser"
        >
          <icon-lucide-pause v-if="live" class="size-3.5" />
          <icon-lucide-play v-else class="size-3.5" />
        </IconButton>
        <button
          v-else-if="!docked"
          type="button"
          class="shrink-0 rounded px-2 py-0.5 text-xs hover:bg-accent"
          @click="toggleBrowser"
        >
          {{ live ? 'Pause' : 'Open browser' }}
        </button>
      </template>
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
      <button
        v-if="parkedAfterFocusSwitch && !placed && !suspended && !docked"
        type="button"
        class="group/resume-browser pointer-events-auto absolute inset-0 grid cursor-pointer place-items-center overflow-hidden rounded-sm p-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
        :aria-label="`Resume ${browser.name}`"
        data-editor-input-surface
        @pointerdown.stop
        @click.stop.left.exact="wakeParkedBrowser"
      >
        <span
          :data-has-still="!!backdrop.src.value"
          class="pointer-events-none max-w-full truncate rounded-md border border-island-border bg-panel px-2 py-1 text-xs text-panel-foreground data-[has-still=true]:opacity-0 group-hover/resume-browser:data-[has-still=true]:opacity-100 group-focus-visible/resume-browser:data-[has-still=true]:opacity-100"
        >
          Resume browser
        </span>
      </button>
      <p v-if="permissionError || error" role="status" class="m-2 text-xs text-muted">
        {{ permissionError || error }}
      </p>
    </div>
  </div>
</template>
