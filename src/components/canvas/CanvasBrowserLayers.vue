<script setup lang="ts">
import { useDocumentVisibility, useMutationObserver } from '@vueuse/core'
import { computed, ref } from 'vue'

import type { ViewportTransform } from '@open-pencil/core/geometry'
import { OPEN_PENCIL_PLUGIN_DATA, readPluginData } from '@open-pencil/scene-graph/plugin-data'

import { canPlaceCanvasBrowser, supportsCanvasBrowsers } from '@/app/browser-preview/canvas-layers'
import { hasPreviewOverlay } from '@/app/browser-preview/dock'
import { useEditorStore } from '@/app/editor/active-store'

import CanvasBrowserTile from './CanvasBrowserTile.vue'

const { canvas, view } = defineProps<{
  canvas: HTMLCanvasElement
  view: ViewportTransform & { currentPageId: string }
}>()
const store = useEditorStore()
const visibility = useDocumentVisibility()
const overlay = ref(false)
if (supportsCanvasBrowsers)
  useMutationObserver(
    document.body,
    () => {
      overlay.value = hasPreviewOverlay()
    },
    { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] }
  )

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
</script>

<template>
  <CanvasBrowserTile
    v-for="browser in browsers"
    :key="browser.id + browser.url"
    :browser="browser"
    :canvas="canvas"
    :view="view"
    :suspended="overlay || visibility !== 'visible' || store.state.preparation !== null"
  />
</template>
