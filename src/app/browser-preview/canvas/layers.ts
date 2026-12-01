import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { platform } from '@tauri-apps/plugin-os'
import { isEqual } from 'es-toolkit'
import * as v from 'valibot'

import { OPEN_PENCIL_PLUGIN_DATA, withPluginData } from '@open-pencil/scene-graph/plugin-data'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import { validateExtractedPage } from '@/app/browser-preview/dom/schema'
import { browserPickerSchema } from '@/app/browser-preview/picker/schema'
import {
  canvasBrowserEscapeSchema,
  captureBytes,
  type CanvasBrowserEscape
} from '@/app/browser-preview/schema'
import type { EditorStore } from '@/app/editor/active-store'
import { IS_TAURI } from '@/constants'

import { MAX_BROWSER_VIEW_HEIGHT, MAX_BROWSER_VIEW_WIDTH } from './viewport'

export const supportsCanvasBrowsers = IS_TAURI && platform() === 'macos'

const INITIAL_BROWSER_SIZE = { width: 430, height: 332 }
const BROWSER_PLACEMENT_GAP = 24

export function canPlaceCanvasBrowser(url: string): boolean {
  if (!supportsCanvasBrowsers) return false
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
  const id = placeCanvasBrowser(store, url, `Browser · ${new URL(url).origin}`)
  if (id) store.canvasBrowsers.adopt(id, url, createCanvasBrowserSession(url))
  return id
}

export interface CanvasBrowserPlacement {
  bounds: Rect
  viewport: Pick<Rect, 'width' | 'height'>
}

/** Use the fully visible rectangle at first so the native view never covers editor chrome. */
export function canvasBrowserPlacement(
  body: DOMRect,
  canvas: DOMRect,
  viewport: CanvasBrowserPlacement['viewport'],
  obstacles: Rect[]
): CanvasBrowserPlacement | null {
  const { x, y, width, height } = body
  if (
    x < Math.max(0, canvas.left) ||
    y < Math.max(0, canvas.top) ||
    body.right > Math.min(window.innerWidth, canvas.right) ||
    body.bottom > Math.min(window.innerHeight, canvas.bottom) ||
    width < 1 ||
    width > MAX_BROWSER_VIEW_WIDTH ||
    height < 1 ||
    height > MAX_BROWSER_VIEW_HEIGHT ||
    viewport.height < 1 ||
    obstacles.some(
      (obstacle) =>
        x < canvas.x + obstacle.x + obstacle.width &&
        x + width > canvas.x + obstacle.x &&
        y < canvas.y + obstacle.y + obstacle.height &&
        y + height > canvas.y + obstacle.y
    )
  )
    return null
  return { bounds: { x, y, width, height }, viewport }
}

type CanvasBrowserAction = 'back' | 'forward' | 'reload' | 'close'
export type CanvasBrowserStatus = 'loading' | 'ready' | 'failed'

export type CanvasBrowserSession = ReturnType<typeof createCanvasBrowserSession>

export function createCanvasBrowserSession(url: string) {
  const session = crypto.randomUUID()
  let queue: Promise<unknown> = Promise.resolve()
  let disposed = false
  let startingWorktree = false
  let worktreeRoot: string | undefined
  let appliedPlacement: CanvasBrowserPlacement | null | undefined = null
  function enqueue<Result>(operation: () => Promise<Result>) {
    const next = queue.then(operation)
    queue = next.catch(() => undefined)
    return next
  }

  function call(command: string, input: Record<string, unknown>) {
    return invoke(command, { session, ...input })
  }

  async function drag(token: string, action: 'start' | 'stop' | 'read') {
    if (disposed) throw new Error('The canvas browser closed.')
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
    get worktree() {
      return !disposed && worktreeRoot ? { root: worktreeRoot, session } : undefined
    },
    attachWorktree(root: string, script?: string) {
      return enqueue(async () => {
        if (disposed) throw new Error('The canvas browser closed.')
        startingWorktree = script !== undefined
        try {
          const attached = await invoke<{ worktreeRoot: string }>(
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
    sync(placement: CanvasBrowserPlacement | null) {
      if (disposed) return Promise.resolve()
      return enqueue(async () => {
        if (isEqual(appliedPlacement, placement)) return
        try {
          await call('canvas_browser_sync', { url, placement })
          appliedPlacement = placement
        } catch (reason) {
          // A native call can fail after moving the view. Force the next sync to reconcile it.
          appliedPlacement = undefined
          await call('canvas_browser_sync', { url, placement: null }).catch(() => undefined)
          throw reason
        }
      })
    },
    action(action: Exclude<CanvasBrowserAction, 'close'>) {
      if (disposed) return Promise.resolve()
      return enqueue(() => call('canvas_browser_action', { action }))
    },
    async listen(
      onStatus: (status: CanvasBrowserStatus) => void,
      onEscape: (event: CanvasBrowserEscape) => void,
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
          await listen<unknown>(`canvas-browser-escape:${session}`, ({ payload }) => {
            if (disposed) return
            const result = v.safeParse(canvasBrowserEscapeSchema, payload)
            if (result.success) onEscape(result.output)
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
    captureFrame: async (parked = false) => {
      if (disposed) throw new Error('The canvas browser closed.')
      // A slow capture must never delay hiding or closing the native view.
      return captureBytes(await call('canvas_browser_frame', { parked }))
    },
    drag,
    async extractDrag(token: string, url: string) {
      if (disposed) throw new Error('The canvas browser closed.')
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
      // Interrupt a launch in flight. The queued close also handles a launch just entering IPC.
      if (startingWorktree)
        void call('canvas_browser_action', { action: 'close' }).catch(() => undefined)
      return enqueue(() =>
        call('canvas_browser_action', { action: 'close' satisfies CanvasBrowserAction })
      )
    }
  }
}
