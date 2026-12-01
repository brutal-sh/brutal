<script setup lang="ts">
import { useDocumentVisibility, useMutationObserver } from '@vueuse/core'
import { computed, onScopeDispose, ref, watch } from 'vue'

import type { ViewportTransform } from '@open-pencil/core/geometry'
import { OPEN_PENCIL_PLUGIN_DATA, readPluginData } from '@open-pencil/scene-graph/plugin-data'

import { canPlaceCanvasBrowser, supportsCanvasBrowsers } from '@/app/browser-preview/canvas/layers'
import { hasPreviewOverlay } from '@/app/browser-preview/dock'
import { useActiveEditorStoreRef, useEditorStore } from '@/app/editor/active-store'
import { canvasOverlayObstacles } from '@/app/editor/canvas/obstacles'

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
const chromeGeometry = ref('')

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
const browserIds = computed(() => new Set(browsers.value.map((browser) => browser.id)))
const drag = useCanvasBrowserDrag(canvas, store, () => browserIds.value)
if (supportsCanvasBrowsers)
  useMutationObserver(
    document.body,
    () => {
      if (!browsers.value.length) return
      overlay.value = hasPreviewOverlay()
      chromeGeometry.value = JSON.stringify(canvasOverlayObstacles(canvas))
    },
    { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] }
  )
</script>

<template>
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
  />
</template>
