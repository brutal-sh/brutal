import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { platform } from '@tauri-apps/plugin-os'
import { isEqual } from 'es-toolkit'
import * as v from 'valibot'

import {
  isDocumentRelativeBrowserAddress,
  OPEN_PENCIL_PLUGIN_DATA,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import { chooseDocumentHTML, discardDocumentHTML } from '@/app/browser-preview/document-html'
import { validateExtractedPage } from '@/app/browser-preview/dom/schema'
import { browserPickerSchema } from '@/app/browser-preview/picker/schema'
import {
  canvasBrowserInputSchema,
  captureBytes,
  type CanvasBrowserInput
} from '@/app/browser-preview/schema'
import type { EditorStore } from '@/app/editor/active-store'
import { IS_TAURI } from '@/constants'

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
    pluginData: withPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl, url)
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

type CanvasBrowserPosition = CanvasBrowserPlacement | 'offscreen' | null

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

type CanvasBrowserAction = 'back' | 'forward' | 'reload' | 'focus' | 'close'
export type CanvasBrowserPreviewCommand =
  | 'browser_preview_status'
  | 'browser_preview_action'
  | 'browser_preview_backdrop'
  | 'browser_preview_screenshot'
  | 'browser_preview_extract'
  | 'browser_preview_picker'
export type CanvasBrowserStatus = 'loading' | 'ready' | 'failed'

export type CanvasBrowserSession = ReturnType<typeof createCanvasBrowserSession>

export function createCanvasBrowserSession(url: string, callNative: typeof invoke = invoke) {
  const session = crypto.randomUUID()
  let queue: Promise<unknown> = Promise.resolve()
  let disposed = false
  let startingWorktree = false
  let worktreeRoot: string | undefined
  const localDocument = isDocumentRelativeBrowserAddress(url)
  let documentRequestId: string | undefined
  let pendingDocumentNavigation: string | undefined
  let documentAuthorized = false
  let appliedPosition: CanvasBrowserPosition | undefined = null
  let requestedPosition: CanvasBrowserPosition = null
  let hidingForTabClose = false
  function enqueue<Result>(operation: () => Promise<Result>) {
    const next = queue.then(operation)
    queue = next.catch(() => undefined)
    return next
  }

  function call(command: string, input: Record<string, unknown>) {
    return callNative(command, { session, ...input })
  }

  function discard(request: string) {
    return discardDocumentHTML(callNative, request, session).catch((reason: unknown) =>
      console.warn('[Canvas browser] Could not revoke local HTML access', reason)
    )
  }

  function cancelDocumentHTMLNavigation() {
    const request = pendingDocumentNavigation
    pendingDocumentNavigation = undefined
    return request ? discard(request) : Promise.resolve()
  }

  function revokeDocumentHTML() {
    void cancelDocumentHTMLNavigation()
    const request = documentRequestId
    documentRequestId = undefined
    documentAuthorized = false
    if (request) void discard(request)
    return !!request
  }

  function close() {
    appliedPosition = undefined
    return call('canvas_browser_action', { action: 'close' satisfies CanvasBrowserAction })
  }

  async function applyPosition(position: CanvasBrowserPosition) {
    const keepMediaPlaying = position === 'offscreen'
    const placement = keepMediaPlaying ? null : position
    const request = documentRequestId
    if (placement && localDocument && (!documentAuthorized || !request)) return
    if (isEqual(appliedPosition, position)) return
    appliedPosition = undefined
    try {
      await call('canvas_browser_sync', {
        url,
        placement,
        keepMediaPlaying,
        documentRequestId: placement ? request : undefined
      })
      appliedPosition = position
    } catch (reason) {
      // A native call can fail after moving the view. Force the next sync to reconcile it.
      await call('canvas_browser_sync', { url, placement: null }).catch(() => undefined)
      throw reason
    }
  }

  function sync(position: CanvasBrowserPosition) {
    if (disposed) return Promise.resolve()
    requestedPosition = position
    if (hidingForTabClose) return Promise.resolve()
    return enqueue(async () => {
      if (!disposed && !hidingForTabClose) await applyPosition(position)
    })
  }

  async function drag(token: string, action: 'start' | 'stop' | 'read' | 'context') {
    if (disposed) throw new Error('The canvas browser closed.')
    if (localDocument) throw new Error('Element import is unavailable for local HTML previews.')
    const requestId = crypto.randomUUID()
    const result = v.safeParse(
      browserPickerSchema,
      await enqueue(() => call('canvas_browser_drag', { requestId, token, action }))
    )
    if (!result.success || result.output.requestId !== requestId)
      throw new Error('The browser returned an expired element selection.')
    return result.output
  }

  return {
    id: session,
    get worktree() {
      return !disposed && worktreeRoot ? { root: worktreeRoot, session } : undefined
    },
    attachWorktree(root: string, script?: string) {
      return enqueue(async () => {
        if (disposed) throw new Error('The canvas browser closed.')
        startingWorktree = script !== undefined
        try {
          const attached = await callNative<{ worktreeRoot: string }>(
            'canvas_browser_attach_worktree',
            {
              input: { session, worktreeRoot: root, endpoint: url, script }
            }
          )
          worktreeRoot = attached.worktreeRoot
        } finally {
          startingWorktree = false
        }
      })
    },
    async authorizeDocumentHTML(document: string, isCurrent: () => boolean) {
      if (!localDocument || disposed || documentRequestId) return false
      const request = crypto.randomUUID()
      documentRequestId = request
      const requestIsCurrent = () => !disposed && documentRequestId === request && isCurrent()
      try {
        await queue
        if (!requestIsCurrent()) return false
        const selected = await chooseDocumentHTML(callNative, request, document, url, session)
        const accepted = selected && requestIsCurrent()
        if (documentRequestId === request) documentAuthorized = accepted
        return accepted
      } finally {
        if (!documentAuthorized || documentRequestId !== request) {
          if (documentRequestId === request) documentRequestId = undefined
          await discard(request)
        }
      }
    },
    closeDocumentHTML() {
      return revokeDocumentHTML() ? enqueue(close) : Promise.resolve()
    },
    sync,
    hideForTabClose() {
      hidingForTabClose = true
      // An absent or already hidden view needs no native call. A placement in flight
      // clears appliedPosition while it changes the native view.
      if (appliedPosition === null || appliedPosition === 'offscreen') return Promise.resolve()
      return enqueue(async () => {
        if (hidingForTabClose) await applyPosition(null)
      })
    },
    resumeAfterTabCloseCancelled() {
      if (!hidingForTabClose) return Promise.resolve()
      hidingForTabClose = false
      return sync(requestedPosition)
    },
    action(action: Exclude<CanvasBrowserAction, 'close'>) {
      if (disposed) return Promise.resolve()
      return enqueue(() => call('canvas_browser_action', { action }))
    },
    async readText() {
      if (disposed || localDocument) throw new Error('The shared browser is unavailable.')
      const text = await call('canvas_browser_read_text', {})
      if (typeof text !== 'string') throw new Error('The browser returned invalid text.')
      return text
    },
    async location() {
      if (disposed) return undefined
      const location = await call('canvas_browser_location', {})
      return typeof location === 'string' ? location : undefined
    },
    navigate(url: string) {
      if (disposed) return Promise.reject(new Error('The canvas browser closed.'))
      return enqueue(async () => {
        if ((await call('canvas_browser_navigate', { url })) === false)
          throw new Error('Choose the new folder from the browser sidebar.')
      })
    },
    cancelDocumentHTMLNavigation,
    async navigateDocumentHTML(document: string, address: string, isCurrent: () => boolean) {
      const initial = documentRequestId
      if (!localDocument || !initial || !documentAuthorized)
        throw new Error('Open the local canvas browser before choosing another folder.')
      const current = () => !disposed && documentRequestId === initial && isCurrent()
      const knownFolder = await enqueue(async () => {
        if (!current()) return false
        return v.parse(v.boolean(), await call('canvas_browser_navigate', { url: address }))
      })
      if (!current()) return false
      if (knownFolder) return true

      await cancelDocumentHTMLNavigation()
      if (!current()) return false
      const request = crypto.randomUUID()
      pendingDocumentNavigation = request
      const pending = () => pendingDocumentNavigation === request && current()
      let accepted = false
      try {
        const selected = await chooseDocumentHTML(callNative, request, document, address, session)
        if (!selected || !pending()) return false
        accepted = await enqueue(async () => {
          if (!pending()) return false
          pendingDocumentNavigation = undefined
          return v.parse(
            v.boolean(),
            await call('canvas_browser_navigate', { url: address, documentRequestId: request })
          )
        })
        return accepted
      } finally {
        if (pendingDocumentNavigation === request) pendingDocumentNavigation = undefined
        if (!accepted) await discard(request)
      }
    },
    preview(command: CanvasBrowserPreviewCommand, input: Record<string, unknown> = {}) {
      if (disposed) return Promise.reject(new Error('The canvas browser closed.'))
      return call(command, input)
    },
    async listen(
      onStatus: (status: CanvasBrowserStatus) => void,
      onInput: (event: CanvasBrowserInput) => void,
      onLink: (url: string) => void
    ): Promise<UnlistenFn> {
      const stops: UnlistenFn[] = []
      const stop = () => {
        for (const unsubscribe of stops) unsubscribe()
      }
      try {
        stops.push(
          await listen<unknown>(`canvas-browser-status:${session}`, ({ payload }) => {
            if (
              !disposed &&
              (payload === 'loading' || payload === 'ready' || payload === 'failed')
            ) {
              onStatus(payload)
            }
          })
        )
        stops.push(
          await listen<unknown>(`canvas-browser-input:${session}`, ({ payload }) => {
            if (disposed) return
            const result = v.safeParse(canvasBrowserInputSchema, payload)
            if (result.success) onInput(result.output)
          })
        )
        stops.push(
          await listen<unknown>(`canvas-browser-link:${session}`, ({ payload }) => {
            if (!disposed && typeof payload === 'string') onLink(payload)
          })
        )
        return stop
      } catch (reason) {
        stop()
        throw reason
      }
    },
    captureFrame: async (
      frame: 'backdrop' | 'parked' | 'parked-fallback' | 'attachment' = 'backdrop'
    ) => {
      if (disposed) throw new Error('The canvas browser closed.')
      const request = documentRequestId
      const approvalIsCurrent = () =>
        !disposed && documentAuthorized && request !== undefined && documentRequestId === request
      if (localDocument) {
        if (frame === 'attachment')
          throw new Error('Local HTML previews cannot be attached to chat.')
        if (!approvalIsCurrent()) throw new Error('Open the local HTML preview first.')
      }
      // A slow capture must never delay hiding or closing the native view.
      const bytes = await call('canvas_browser_frame', { frame })
      if (localDocument && !approvalIsCurrent())
        throw new Error('The local HTML preview changed during capture.')
      return captureBytes(bytes)
    },
    drag,
    async extractDrag(token: string, url: string) {
      if (disposed) throw new Error('The canvas browser closed.')
      if (localDocument) throw new Error('Element import is unavailable for local HTML previews.')
      const requestId = crypto.randomUUID()
      return validateExtractedPage(
        await enqueue(() => call('canvas_browser_drag', { requestId, token, action: 'extract' })),
        requestId,
        url
      )
    },
    dispose() {
      if (disposed) return Promise.resolve()
      disposed = true
      revokeDocumentHTML()
      // Interrupt a launch in flight. The queued close also handles a launch just entering IPC.
      if (startingWorktree)
        void call('canvas_browser_action', { action: 'close' }).catch(() => undefined)
      return enqueue(close)
    }
  }
}
