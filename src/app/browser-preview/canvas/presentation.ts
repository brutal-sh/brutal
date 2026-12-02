import { OPEN_PENCIL_PLUGIN_DATA, readPluginData } from '@open-pencil/scene-graph/plugin-data'

import type { EditorStore } from '@/app/editor/active-store'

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
  if (store.state.play || store.state.preparation) return true
  let presented = browsers
  if (browsers.length > MAX_PRESENTED_BROWSERS) {
    const recent = new Set([...store.state.selectedIds].slice(-MAX_PRESENTED_BROWSERS))
    presented = browsers.filter((browser) => recent.has(browser.id))
  }

  store.canvasBrowsers.closeSidebar()
  store.canvasBrowsers.cancelActivePicker()
  store.canvasBrowsers.presentedIds.value = presented.map((node) => node.id)
  return true
}
