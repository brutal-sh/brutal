import { OPEN_PENCIL_PLUGIN_DATA, readPluginData } from '@open-pencil/scene-graph/plugin-data'

import type { EditorStore } from '@/app/editor/active-store'
import { toast } from '@/app/shell/ui'

import { canPlaceCanvasBrowser } from './layers'

const MAX_PRESENTED_BROWSERS = 5

export function selectedBrowserLayers(store: EditorStore) {
  const { currentPageId, selectedIds } = store.state
  if (!selectedIds.size) return []
  const browsers = store.graph.getChildren(currentPageId).filter((node) => {
    if (!selectedIds.has(node.id) || !node.visible) return false
    const url = readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl)
    return !!url && canPlaceCanvasBrowser(url)
  })
  return browsers.length === selectedIds.size ? browsers : []
}

export function presentBrowsers(store: EditorStore) {
  const browsers = selectedBrowserLayers(store)
  if (!browsers.length) return false
  if (browsers.length > MAX_PRESENTED_BROWSERS) {
    toast.error(`Select up to ${MAX_PRESENTED_BROWSERS} browsers to present together.`)
    return true
  }
  if (store.state.play || store.state.preparation) return true
  store.canvasBrowsers.closeSidebar()
  store.canvasBrowsers.cancelActivePicker()
  store.canvasBrowsers.presentedIds.value = browsers.map((node) => node.id)
  return true
}
