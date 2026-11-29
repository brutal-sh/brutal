import type { SceneGraph } from '@open-pencil/scene-graph'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'

import type { EditorStore } from '@/app/editor/active-store'

export interface PresentationSlide {
  id: string
  name: string
  scale: number
}

const MAX_SLIDE_EDGE = 1920

const { slideOrder, slideOrderBasis } = OPEN_PENCIL_PLUGIN_DATA

/** Apply authored order first, using the document's default order for the remaining frames. */
function orderedFrames(graph: SceneGraph, pageId: string) {
  const frames = graph
    .getChildren(pageId)
    .filter((node) => node.type === 'FRAME' && !node.internalOnly)
  if (readPluginData(graph.getNode(graph.rootId)?.pluginData, slideOrderBasis) !== 'document')
    frames.reverse()
  return frames
    .map((node) => ({ node, order: readPluginData(node.pluginData, slideOrder) }))
    .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER))
}

export function collectPresentationSlides(graph: SceneGraph, pageId: string): PresentationSlide[] {
  return orderedFrames(graph, pageId)
    .map(({ node }) => node)
    .filter((node) => node.visible)
    .map((node) => ({
      id: node.id,
      name: node.name,
      scale: Math.min(2, MAX_SLIDE_EDGE / Math.max(1, node.width, node.height))
    }))
}

export function movePresentationSlide(store: EditorStore, id: string, targetId: string) {
  if (id === targetId || store.state.readOnly) return false
  const frames = orderedFrames(store.graph, store.state.currentPageId)
  const from = frames.findIndex(({ node }) => node.id === id && node.visible)
  const to = frames.findIndex(({ node }) => node.id === targetId && node.visible)
  if (from === -1 || to === -1) return false
  const moving = frames[from]
  frames.splice(from, 1)
  frames.splice(to, 0, moving)
  // Hidden frames keep an order so showing one does not send it to the end of the deck.
  store.undo.runBatch('Reorder slides', () => {
    frames.forEach(({ node, order }, index) => {
      if (index !== order) {
        store.updateNodeWithUndo(
          node.id,
          { pluginData: withPluginData(node.pluginData, slideOrder, index) },
          'Reorder slides'
        )
      }
    })
  })
  return true
}

export function presentationIndex(index: number, count: number): number {
  return Math.max(0, Math.min(count - 1, index))
}
