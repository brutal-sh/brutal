import { ZOOM_SCALE_MAX } from '@open-pencil/core/constants'

import type { EditorStore } from '@/app/editor/active-store'

export function stepCanvasZoom(store: EditorStore, direction: 'in' | 'out') {
  const { x, y } = store.viewportCanvasCenter()
  const zoom = store.state.zoom
  store.setZoomAroundPoint(direction === 'in' ? zoom * ZOOM_SCALE_MAX : zoom / ZOOM_SCALE_MAX, x, y)
}
