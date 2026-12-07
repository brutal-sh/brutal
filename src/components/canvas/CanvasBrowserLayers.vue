<script setup lang="ts">
import {
  useDocumentVisibility,
  useEventListener,
  useMutationObserver,
  useResizeObserver
} from '@vueuse/core'
import { isEqual } from 'es-toolkit'
import { computed, nextTick, onScopeDispose, ref, shallowReactive, shallowRef, watch } from 'vue'

import type { ViewportTransform } from '@open-pencil/core/geometry'
import { OPEN_PENCIL_PLUGIN_DATA, readPluginData } from '@open-pencil/scene-graph/plugin-data'

import { canPlaceCanvasBrowser, supportsCanvasBrowsers } from '@/app/browser-preview/canvas/layers'
import { presentBrowsers } from '@/app/browser-preview/canvas/presentation'
import { frameCanvasBrowser } from '@/app/browser-preview/canvas/viewport'
import { hasPreviewOverlay, previewNotificationBounds } from '@/app/browser-preview/dock'
import { useActiveEditorStoreRef, useEditorStore } from '@/app/editor/active-store'
import { canvasOverlayObstacles, canvasViewportRect } from '@/app/editor/canvas/obstacles'
import { isEditing, overlayHandlesKeyboard } from '@/app/shell/keyboard/focus'
import AppDialog from '@/components/ui/dialog/AppDialog.vue'

import CanvasBrowserTile from './CanvasBrowserTile.vue'
import { useCanvasBrowserDrag } from './useCanvasBrowserDrag'

const { canvas, view } = defineProps<{
  canvas: HTMLCanvasElement
  view: ViewportTransform & { currentPageId: string }
}>()
const store = useEditorStore()
const activeStore = useActiveEditorStoreRef()
function documentSource() {
  const { path } = store.getSourceIdentity()
  return activeStore.value === store &&
    !store.getStorageBinding() &&
    path === store.getDocumentFilePath()
    ? path
    : null
}
onScopeDispose(store.canvasBrowsers.registerDocumentSource(documentSource))
watch(documentSource, store.canvasBrowsers.invalidateDocumentHTML, { flush: 'sync' })
const visibility = useDocumentVisibility()
const overlay = ref(false)
const presentationCovered = ref(false)
function measureChrome() {
  return {
    viewport: canvasViewportRect(canvas),
    obstacles: canvasOverlayObstacles(canvas),
    notifications: previewNotificationBounds()
  }
}
const chromeGeometry = shallowRef(measureChrome())

const browsers = computed(() => {
  if (!supportsCanvasBrowsers) return []
  void store.state.sceneVersion
  return store.graph.getChildren(view.currentPageId).flatMap((node) => {
    const url = readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl)
    if (!url || !node.visible || !canPlaceCanvasBrowser(url)) return []
    return [
      {
        id: node.id,
        name: node.name,
        url,
        x: node.x,
        y: node.y,
        width: node.width,
        height: node.height
      }
    ]
  })
})

if (supportsCanvasBrowsers)
  onScopeDispose(
    store.canvasBrowsers.registerSelectionFraming(() => {
      if (activeStore.value !== store || !canvas.isConnected || store.state.selectedIds.size !== 1)
        return false
      const browser = browsers.value.find(({ id }) => store.state.selectedIds.has(id))
      if (!browser) return false
      const next = frameCanvasBrowser(
        browser,
        canvasViewportRect(canvas),
        canvasOverlayObstacles(canvas)
      )
      if (!next) return false

      const { clientWidth, clientHeight } = canvas
      store.setViewportSize(clientWidth, clientHeight)
      store.centerOn(
        (clientWidth / 2 - next.panX) / next.zoom,
        (clientHeight / 2 - next.panY) / next.zoom,
        next.zoom
      )
      return true
    })
  )

const browserIds = computed(() => new Set(browsers.value.map((browser) => browser.id)))
const drag = useCanvasBrowserDrag(canvas, store, () => browserIds.value)
const { presentedIds } = store.canvasBrowsers
const presentationTargets = shallowReactive(new Map<string, HTMLElement>())
const presentationDescription = computed(() => {
  const selected = store.state.selectedIds.size
  const presented = presentedIds.value.length
  return presented && selected > presented
    ? `Showing ${presented} of ${selected} selected browsers.`
    : undefined
})
const presentationOpen = computed({
  get: () => presentedIds.value.length > 0,
  set: (open) => {
    if (!open) presentedIds.value = []
  }
})

function setPresentationTarget(id: string, element: unknown) {
  if (element instanceof HTMLElement) presentationTargets.set(id, element)
  else presentationTargets.delete(id)
}

function restoreCanvasFocus(event: Event) {
  event.preventDefault()
  void nextTick(() => {
    if (canvas.isConnected && activeStore.value === store) canvas.focus({ preventScroll: true })
  })
}

watch(
  browserIds,
  (ids) => {
    if (presentedIds.value.some((id) => !ids.has(id))) presentationOpen.value = false
  },
  { immediate: true }
)
if (supportsCanvasBrowsers)
  useEventListener(window, 'keydown', (event) => {
    if (
      event.code !== 'Enter' ||
      !(event.metaKey || event.ctrlKey) ||
      event.altKey ||
      event.shiftKey ||
      event.repeat ||
      !canvas.isConnected ||
      activeStore.value !== store ||
      isEditing(event) ||
      overlayHandlesKeyboard(event)
    )
      return
    if (presentBrowsers(store)) event.preventDefault()
  })

if (supportsCanvasBrowsers) {
  function refreshChrome() {
    if (!browsers.value.length) return
    const geometry = measureChrome()
    if (!isEqual(chromeGeometry.value, geometry)) chromeGeometry.value = geometry
  }

  watch(browsers, refreshChrome, { flush: 'post' })
  useResizeObserver(() => canvas, refreshChrome)
  useEventListener(window, 'resize', refreshChrome)
  useEventListener(document, 'animationend', (event) => {
    if (event.target instanceof Element && event.target.matches('[data-slot="toast"]'))
      refreshChrome()
  })
  useMutationObserver(
    document.body,
    () => {
      if (!browsers.value.length) return
      overlay.value = hasPreviewOverlay()
      presentationCovered.value = hasPreviewOverlay('browser-presentation')
      refreshChrome()
    },
    { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] }
  )
}
</script>

<template>
  <AppDialog
    v-model:open="presentationOpen"
    heading="Live browser presentation"
    :description="presentationDescription"
    close-label="Stop presenting"
    size="screen"
    height="screen"
    data-browser-presentation
    :ui="{
      content: 'top-10 h-[calc(100dvh-3rem)] max-h-[calc(100dvh-3rem)] translate-y-0 animate-none!',
      body: 'flex min-h-0 flex-col overflow-hidden [@media(max-height:440px)]:p-2'
    }"
    @close-auto-focus="restoreCanvasFocus"
  >
    <div
      class="grid min-h-0 flex-1 gap-2 data-[layout=two]:grid-cols-2 data-[layout=three]:grid-cols-3 data-[layout=four]:grid-cols-2 data-[layout=four]:grid-rows-2 data-[layout=five]:grid-cols-3 data-[layout=five]:grid-rows-2"
      :data-layout="['', 'one', 'two', 'three', 'four', 'five'][presentedIds.length]"
    >
      <div
        v-for="id in presentedIds"
        :key="id"
        :ref="(element) => setPresentationTarget(id, element)"
        class="min-h-0 min-w-0 overflow-hidden rounded-md border border-island-border bg-panel"
      />
    </div>
  </AppDialog>
  <CanvasBrowserTile
    v-for="browser in browsers"
    :key="`${store.canvasBrowsers.generation.value}:${browser.id}:${browser.url}`"
    :browser="browser"
    :canvas="canvas"
    :view="view"
    :drag="drag"
    :read-only="store.state.readOnly"
    :chrome-geometry="chromeGeometry"
    :suspended="overlay || visibility !== 'visible' || store.state.preparation !== null"
    :presentation-target="presentationTargets.get(browser.id)"
    :presentation-suspended="
      presentationCovered || visibility !== 'visible' || store.state.preparation !== null
    "
    @stop-presentation="presentationOpen = false"
  />
</template>
