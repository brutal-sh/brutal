import { invoke } from '@tauri-apps/api/core'
import { platform } from '@tauri-apps/plugin-os'
import { pick } from 'es-toolkit'
import type * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'
import {
  type canvasBrowserViewportSchema,
  isDocumentRelativeBrowserAddress,
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import type { EditorStore } from '@/app/editor/active-store'
import { IS_TAURI } from '@/constants'

import { CanvasDocumentAccess } from './document-access'
import { SessionTransport, sessionActions, sessionEvents } from './transport'
import { CanvasBrowserView } from './view'
import {
  MAX_BROWSER_VIEW_HEIGHT,
  MAX_BROWSER_VIEW_WIDTH,
  visibleCanvasBrowserBounds
} from './viewport'

export const supportsCanvasBrowsers = IS_TAURI && platform() === 'macos'

const INITIAL_BROWSER_SIZE = { width: 430, height: 332 }
const BROWSER_PLACEMENT_GAP = 24

export function canPlaceCanvasBrowser(url: string): boolean {
  if (!supportsCanvasBrowsers) return false
  if (isDocumentRelativeBrowserAddress(url)) return true
  try {
    const target = new URL(url)
    return (
      (target.protocol === 'http:' || target.protocol === 'https:') &&
      !target.username &&
      !target.password
    )
  } catch {
    return false
  }
}

export function withBrowserStartURL(entries: SceneNode['pluginData'], url: string) {
  const { canvasBrowserViewport } = OPEN_PENCIL_PLUGIN_DATA
  if (readPluginData(entries, OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl) === url) return entries
  const next = withPluginData(entries, OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl, url)
  const saved = readPluginData(entries, canvasBrowserViewport)
  if (saved?.scrollX === undefined && saved?.scrollY === undefined) return next
  const retained = pick(saved, ['zoom', 'deviceId'])
  return withPluginData(
    next,
    canvasBrowserViewport,
    Object.keys(retained).length ? retained : undefined
  )
}

export function placeCanvasBrowser(store: EditorStore, url: string, title: string) {
  if (store.state.readOnly || !canPlaceCanvasBrowser(url)) return undefined
  const { panX, panY, zoom, currentPageId } = store.state
  const { width, height } = INITIAL_BROWSER_SIZE
  const canvas = store.renderer
  const x = ((canvas?.viewportWidth ?? window.innerWidth) / 2 - panX) / zoom - width / 2
  const y = ((canvas?.viewportHeight ?? window.innerHeight) / 2 - panY) / zoom - height / 2
  const row = store.graph
    .getChildren(currentPageId)
    .filter((child) => child.visible && child.y < y + height && y < child.y + child.height)
    .toSorted((a, b) => a.x - b.x)
  let left = x
  for (const child of row) {
    const next = child.x + child.width + BROWSER_PLACEMENT_GAP
    if (left < next && child.x < left + width + BROWSER_PLACEMENT_GAP) left = next
  }

  const id = store.createShape('FRAME', left, y, width, height, currentPageId, title)
  const node = store.graph.getNode(id)
  if (!node) return undefined
  store.graph.updateNode(id, {
    fills: [],
    clipsContent: false,
    pluginData: withBrowserStartURL(node.pluginData, url)
  })
  store.select([id])
  store.requestRender()
  return id
}

export function placeLiveCanvasBrowser(store: EditorStore, url: string) {
  if (!canPlaceCanvasBrowser(url)) return undefined
  if (isDocumentRelativeBrowserAddress(url)) return placeCanvasBrowser(store, url, 'Local HTML')
  const id = placeCanvasBrowser(store, url, `Browser · ${new URL(url).origin}`)
  if (id) store.canvasBrowsers.adopt(id, url, createCanvasBrowserSession(url))
  return id
}

export interface CanvasBrowserPlacement {
  bounds: Rect
  clip?: Rect
  viewport: Pick<Rect, 'width' | 'height'>
}

export type CanvasBrowserPosition = CanvasBrowserPlacement | 'offscreen' | null

/** Keep the page layout fixed while clipping the native view to the exposed canvas. */
export function canvasBrowserPlacement(
  body: DOMRect,
  canvas: DOMRect,
  viewport: CanvasBrowserPlacement['viewport'],
  obstacles: Rect[]
): CanvasBrowserPosition {
  const { x, y, width, height } = body
  if (
    width < 1 ||
    width > MAX_BROWSER_VIEW_WIDTH ||
    height < 1 ||
    height > MAX_BROWSER_VIEW_HEIGHT ||
    viewport.height < 1
  )
    return null
  const bounds = { x, y, width, height }
  const left = Math.max(0, canvas.left)
  const top = Math.max(0, canvas.top)
  const right = Math.min(window.innerWidth, canvas.right)
  const bottom = Math.min(window.innerHeight, canvas.bottom)
  if (left >= right || top >= bottom) return null
  if (x + width <= left || x >= right || y + height <= top || y >= bottom) return 'offscreen'
  const clip = visibleCanvasBrowserBounds(
    bounds,
    { x: left, y: top, width: right - left, height: bottom - top },
    obstacles.map((obstacle) => ({
      ...obstacle,
      x: obstacle.x + canvas.x,
      y: obstacle.y + canvas.y
    }))
  )
  if (!clip) return null
  if (clip.x === x && clip.y === y && clip.width === width && clip.height === height) {
    return { bounds, viewport }
  }

  return { bounds, viewport, clip }
}

export type CanvasBrowserAction = 'back' | 'forward' | 'reload' | 'focus' | 'close'

export type CanvasBrowserPreviewCommand =
  | 'browser_preview_status'
  | 'browser_preview_action'
  | 'browser_preview_backdrop'
  | 'browser_preview_screenshot'
  | 'browser_preview_extract'
  | 'browser_preview_picker'
export type CanvasBrowserStatus = 'loading' | 'ready' | 'failed'

export type CanvasBrowserSession = ReturnType<typeof createCanvasBrowserSession>

export type SavedBrowserViewport = v.InferOutput<typeof canvasBrowserViewportSchema>

export function createCanvasBrowserSession(
  url: string,
  callNative: typeof invoke = invoke,
  savedViewport?: SavedBrowserViewport
) {
  const transport = new SessionTransport(url, callNative)
  const access = new CanvasDocumentAccess(transport)
  const view = new CanvasBrowserView(transport, access, savedViewport)
  return {
    id: transport.session,
    ...sessionActions(transport),
    ...sessionEvents(transport, access),
    get worktree() {
      return transport.worktree
    },
    attachWorktree: transport.attachWorktree,
    authorizeDocumentHTML: access.authorizeDocumentHTML,
    cancelDocumentHTMLNavigation: access.cancelDocumentHTMLNavigation,
    navigateDocumentHTML: access.navigateDocumentHTML,
    closeDocumentHTML: () =>
      access.revokeDocumentHTML() ? transport.enqueue(view.close) : Promise.resolve(),
    sync: view.sync,
    hideForTabClose: view.hideForTabClose,
    resumeAfterTabCloseCancelled: view.resumeAfterTabCloseCancelled,
    dispose() {
      if (transport.disposed) return Promise.resolve()
      transport.disposed = true
      access.revokeDocumentHTML()
      transport.interruptLaunch()
      return transport.enqueue(view.close)
    }
  }
}
