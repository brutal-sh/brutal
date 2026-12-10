import type { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import * as v from 'valibot'

import { isDocumentRelativeBrowserAddress } from '@open-pencil/scene-graph/plugin-data'

import { validateExtractedPage } from '@/app/browser-preview/dom/schema'
import { browserPickerSchema } from '@/app/browser-preview/picker/schema'
import {
  canvasBrowserInputSchema,
  captureBytes,
  type CanvasBrowserInput
} from '@/app/browser-preview/schema'

import type { CanvasDocumentAccess } from './document-access'
import type {
  CanvasBrowserAction,
  CanvasBrowserStatus,
  CanvasBrowserPreviewCommand
} from './layers'

export class SessionTransport {
  readonly session = crypto.randomUUID()
  readonly localDocument
  queue: Promise<unknown> = Promise.resolve()
  disposed = false
  private startingWorktree = false
  private worktreeRoot: string | undefined
  constructor(
    readonly url: string,
    readonly callNative: typeof invoke
  ) {
    this.localDocument = isDocumentRelativeBrowserAddress(url)
  }

  enqueue = <Result>(operation: () => Promise<Result>) => {
    const next = this.queue.then(operation)
    this.queue = next.catch(() => undefined)
    return next
  }

  call = (command: string, input: Record<string, unknown>) =>
    this.callNative(command, { session: this.session, ...input })
  get worktree() {
    return !this.disposed && this.worktreeRoot
      ? { root: this.worktreeRoot, session: this.session }
      : undefined
  }

  attachWorktree = (root: string, script?: string) =>
    this.enqueue(async () => {
      if (this.disposed) throw new Error('The canvas browser closed.')
      this.startingWorktree = script !== undefined
      try {
        const attached = await this.callNative<{ worktreeRoot: string }>(
          'canvas_browser_attach_worktree',
          { input: { session: this.session, worktreeRoot: root, endpoint: this.url, script } }
        )
        this.worktreeRoot = attached.worktreeRoot
      } finally {
        this.startingWorktree = false
      }
    })
  interruptLaunch() {
    // Interrupt a launch in flight. The queued close also handles a launch just entering IPC.
    if (this.startingWorktree)
      void this.call('canvas_browser_action', { action: 'close' }).catch(() => undefined)
  }
}

export function sessionActions(transport: SessionTransport) {
  const { call, enqueue, localDocument } = transport
  return {
    action(action: Exclude<CanvasBrowserAction, 'close'>) {
      if (transport.disposed) return Promise.resolve()
      return enqueue(() => call('canvas_browser_action', { action }))
    },
    async readText() {
      if (transport.disposed || localDocument) throw new Error('The shared browser is unavailable.')
      const text = await call('canvas_browser_read_text', {})
      if (typeof text !== 'string') throw new Error('The browser returned invalid text.')
      return text
    },
    async location() {
      if (transport.disposed) return undefined
      const location = await call('canvas_browser_location', {})
      return typeof location === 'string' ? location : undefined
    },
    navigate(url: string) {
      if (transport.disposed) return Promise.reject(new Error('The canvas browser closed.'))
      return enqueue(async () => {
        if ((await call('canvas_browser_navigate', { url })) === false)
          throw new Error('Choose the new folder from the browser sidebar.')
      })
    },
    preview(command: CanvasBrowserPreviewCommand, input: Record<string, unknown> = {}) {
      if (transport.disposed) return Promise.reject(new Error('The canvas browser closed.'))
      return call(command, input)
    }
  }
}

export function sessionEvents(transport: SessionTransport, access: CanvasDocumentAccess) {
  return {
    listen: listenToSession(transport),
    ...dragActions(transport),
    captureFrame: async (
      frame: 'backdrop' | 'parked' | 'parked-fallback' | 'attachment' = 'backdrop'
    ) => {
      if (transport.disposed) throw new Error('The canvas browser closed.')
      const request = access.documentRequestId
      const approvalIsCurrent = () =>
        !transport.disposed &&
        access.documentAuthorized &&
        request !== undefined &&
        access.documentRequestId === request
      if (transport.localDocument) {
        if (frame === 'attachment')
          throw new Error('Local HTML previews cannot be attached to chat.')
        if (!approvalIsCurrent()) throw new Error('Open the local HTML preview first.')
      }
      // A slow capture must never delay hiding or closing the native view.
      const bytes = await transport.call('canvas_browser_frame', { frame })
      if (transport.localDocument && !approvalIsCurrent())
        throw new Error('The local HTML preview changed during capture.')
      return captureBytes(bytes)
    }
  }
}

function dragActions(transport: SessionTransport) {
  const { localDocument, call, enqueue } = transport
  async function drag(token: string, action: 'start' | 'stop' | 'read' | 'context') {
    if (transport.disposed) throw new Error('The canvas browser closed.')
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
    drag,
    async extractDrag(token: string, url: string) {
      if (transport.disposed) throw new Error('The canvas browser closed.')
      if (localDocument) throw new Error('Element import is unavailable for local HTML previews.')
      const requestId = crypto.randomUUID()
      return validateExtractedPage(
        await enqueue(() => call('canvas_browser_drag', { requestId, token, action: 'extract' })),
        requestId,
        url
      )
    }
  }
}

function listenToSession(transport: SessionTransport) {
  const { session } = transport
  return async function (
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
            !transport.disposed &&
            (payload === 'loading' || payload === 'ready' || payload === 'failed')
          ) {
            onStatus(payload)
          }
        })
      )
      stops.push(
        await listen<unknown>(`canvas-browser-input:${session}`, ({ payload }) => {
          if (transport.disposed) return
          const result = v.safeParse(canvasBrowserInputSchema, payload)
          if (result.success) onInput(result.output)
        })
      )
      stops.push(
        await listen<unknown>(`canvas-browser-link:${session}`, ({ payload }) => {
          if (!transport.disposed && typeof payload === 'string') onLink(payload)
        })
      )
      return stop
    } catch (reason) {
      stop()
      throw reason
    }
  }
}
