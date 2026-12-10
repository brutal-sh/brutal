import { isEqual, pick } from 'es-toolkit'

import type { CanvasDocumentAccess } from './document-access'
import type { CanvasBrowserAction, CanvasBrowserPosition, SavedBrowserViewport } from './layers'
import type { SessionTransport } from './transport'

export class CanvasBrowserView {
  private readonly initialViewport
  private readonly hasSavedViewport
  private restorePending
  private appliedPosition: CanvasBrowserPosition | undefined = null
  private requestedPosition: CanvasBrowserPosition = null
  private hidingForTabClose = false

  constructor(
    private readonly transport: SessionTransport,
    private readonly access: CanvasDocumentAccess,
    savedViewport?: SavedBrowserViewport
  ) {
    this.initialViewport = savedViewport && pick(savedViewport, ['scrollX', 'scrollY', 'zoom'])
    this.hasSavedViewport = !!this.initialViewport && Object.keys(this.initialViewport).length > 0
    this.restorePending = this.hasSavedViewport
  }

  close = () => {
    this.appliedPosition = undefined
    this.restorePending = this.hasSavedViewport
    return this.transport.call('canvas_browser_action', {
      action: 'close' satisfies CanvasBrowserAction
    })
  }

  private async applyPosition(position: CanvasBrowserPosition) {
    const keepMediaPlaying = position === 'offscreen'
    const placement = keepMediaPlaying ? null : position
    const request = this.access.documentRequestId
    if (placement && this.transport.localDocument && (!this.access.documentAuthorized || !request))
      return
    if (isEqual(this.appliedPosition, position)) return
    this.appliedPosition = undefined
    try {
      await this.transport.call('canvas_browser_sync', {
        url: this.transport.url,
        placement,
        keepMediaPlaying,
        ...(placement && this.restorePending ? { initialViewport: this.initialViewport } : {}),
        documentRequestId: placement ? request : undefined
      })
      // Hiding, panning and resuming reuse this view. Only a new child needs the saved scroll.
      if (placement) this.restorePending = false
      this.appliedPosition = position
    } catch (reason) {
      // A native call can fail after moving the view. Force the next sync to reconcile it.
      await this.transport
        .call('canvas_browser_sync', { url: this.transport.url, placement: null })
        .catch(() => undefined)
      throw reason
    }
  }

  sync = (position: CanvasBrowserPosition) => {
    if (this.transport.disposed) return Promise.resolve()
    this.requestedPosition = position
    if (this.hidingForTabClose) return Promise.resolve()
    return this.transport.enqueue(async () => {
      if (!this.transport.disposed && !this.hidingForTabClose) await this.applyPosition(position)
    })
  }

  hideForTabClose = () => {
    this.hidingForTabClose = true
    // An absent or already hidden view needs no native call. A placement in flight
    // clears this.appliedPosition while it changes the native view.
    if (this.appliedPosition === null || this.appliedPosition === 'offscreen')
      return Promise.resolve()
    return this.transport.enqueue(async () => {
      if (this.hidingForTabClose) await this.applyPosition(null)
    })
  }

  resumeAfterTabCloseCancelled = () => {
    if (!this.hidingForTabClose) return Promise.resolve()
    this.hidingForTabClose = false
    return this.sync(this.requestedPosition)
  }
}
