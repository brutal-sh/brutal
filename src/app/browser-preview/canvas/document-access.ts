import * as v from 'valibot'

import { chooseDocumentHTML, discardDocumentHTML } from '@/app/browser-preview/document-html'

import type { SessionTransport } from './transport'

export class CanvasDocumentAccess {
  constructor(private readonly transport: SessionTransport) {}
  documentRequestId: string | undefined
  private pendingDocumentNavigation: string | undefined
  documentAuthorized = false
  private discard(request: string) {
    return discardDocumentHTML(this.transport.callNative, request, this.transport.session).catch(
      (reason: unknown) =>
        console.warn('[Canvas browser] Could not revoke local HTML access', reason)
    )
  }

  cancelDocumentHTMLNavigation = () => {
    const request = this.pendingDocumentNavigation
    this.pendingDocumentNavigation = undefined
    return request ? this.discard(request) : Promise.resolve()
  }

  revokeDocumentHTML() {
    void this.cancelDocumentHTMLNavigation()
    const request = this.documentRequestId
    this.documentRequestId = undefined
    this.documentAuthorized = false
    if (request) void this.discard(request)
    return !!request
  }

  authorizeDocumentHTML = async (document: string, isCurrent: () => boolean) => {
    if (!this.transport.localDocument || this.transport.disposed || this.documentRequestId)
      return false
    const request = crypto.randomUUID()
    this.documentRequestId = request
    const requestIsCurrent = () =>
      !this.transport.disposed && this.documentRequestId === request && isCurrent()
    try {
      await this.transport.queue
      if (!requestIsCurrent()) return false
      const selected = await chooseDocumentHTML(
        this.transport.callNative,
        request,
        document,
        this.transport.url,
        this.transport.session
      )
      const accepted = selected && requestIsCurrent()
      if (this.documentRequestId === request) this.documentAuthorized = accepted
      return accepted
    } finally {
      if (!this.documentAuthorized || this.documentRequestId !== request) {
        if (this.documentRequestId === request) this.documentRequestId = undefined
        await this.discard(request)
      }
    }
  }

  navigateDocumentHTML = async (document: string, address: string, isCurrent: () => boolean) => {
    const initial = this.documentRequestId
    if (!this.transport.localDocument || !initial || !this.documentAuthorized)
      throw new Error('Open the local canvas browser before choosing another folder.')
    const current = () =>
      !this.transport.disposed && this.documentRequestId === initial && isCurrent()
    const knownFolder = await this.transport.enqueue(async () => {
      if (!current()) return false
      return v.parse(
        v.boolean(),
        await this.transport.call('canvas_browser_navigate', { url: address })
      )
    })
    if (!current()) return false
    if (knownFolder) return true

    await this.cancelDocumentHTMLNavigation()
    if (!current()) return false
    const request = crypto.randomUUID()
    this.pendingDocumentNavigation = request
    const pending = () => this.pendingDocumentNavigation === request && current()
    let accepted = false
    try {
      const selected = await chooseDocumentHTML(
        this.transport.callNative,
        request,
        document,
        address,
        this.transport.session
      )
      if (!selected || !pending()) return false
      accepted = await this.transport.enqueue(async () => {
        if (!pending()) return false
        this.pendingDocumentNavigation = undefined
        return v.parse(
          v.boolean(),
          await this.transport.call('canvas_browser_navigate', {
            url: address,
            documentRequestId: request
          })
        )
      })
      return accepted
    } finally {
      if (this.pendingDocumentNavigation === request) this.pendingDocumentNavigation = undefined
      if (!accepted) await this.discard(request)
    }
  }
}
