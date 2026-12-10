import { computed, ref } from 'vue'

import { isDocumentRelativeBrowserAddress } from '@open-pencil/scene-graph/plugin-data'

import { createBrowserBackdrop } from '@/app/browser-preview/backdrop'
import type { BrowserPreviewSession } from '@/app/browser-preview/context'
import { browserViewportPreferences } from '@/app/browser-preview/preferences'
import type { BrowserViewportPreferences, CanvasBrowserInput } from '@/app/browser-preview/schema'

import {
  createCanvasBrowserSession,
  type CanvasBrowserSession,
  type SavedBrowserViewport,
  type CanvasBrowserStatus
} from './layers'

type InputHandler = (event: CanvasBrowserInput) => void
type LinkHandler = (url: string) => void
export type SidebarViewport = BrowserViewportPreferences & Pick<BrowserPreviewSession, 'clipHeight'>

export class BrowserEntry {
  private readonly local
  private readonly native
  private readonly enabled
  private readonly backdrop
  private readonly live
  readonly session: CanvasBrowserSession
  private initialWorktreeReveal
  private readonly status = ref<CanvasBrowserStatus>('loading')
  private owner: symbol | undefined
  private listening: ReturnType<CanvasBrowserSession['listen']> | undefined
  private handlers: { input: InputHandler; openLink: LinkHandler } | undefined
  private permission: Promise<boolean> | undefined
  private readonly permissionError = ref('')
  private permissionRevision = 0
  private sidebarViewport: SidebarViewport | undefined
  pageRevision = 0

  constructor(
    readonly url: string,
    private readonly documentSource: () => string | null,
    prepared?: CanvasBrowserSession,
    savedViewport?: SavedBrowserViewport
  ) {
    this.native = prepared ?? createCanvasBrowserSession(url, undefined, savedViewport)
    this.local = isDocumentRelativeBrowserAddress(url)
    this.enabled = ref(!this.local && !!prepared)
    this.backdrop = createBrowserBackdrop(this.native.captureFrame)
    this.initialWorktreeReveal = !!prepared?.worktree
    this.live = this.local
      ? computed({
          get: () => this.enabled.value,
          set: (opened: boolean) => {
            if (opened === this.enabled.value) return
            this.permissionRevision++
            this.enabled.value = opened
            if (opened) {
              this.permissionError.value = ''
              this.status.value = 'loading'
            } else {
              this.permission = undefined
              this.backdrop.clear()
              void this.native
                .closeDocumentHTML()
                .catch((reason: unknown) => console.warn('[Canvas browser]', reason))
            }
          }
        })
      : this.enabled

    this.session = this.local ? { ...this.native, sync: this.syncDocument } : this.native
  }

  private syncDocument: CanvasBrowserSession['sync'] = async (placement) => {
    if (!placement || placement === 'offscreen') return this.native.sync(placement)
    const currentOwner = this.owner
    const document = this.documentSource()
    const revision = this.permissionRevision
    const current = () =>
      this.owner !== undefined &&
      this.owner === currentOwner &&
      this.live.value &&
      this.permissionRevision === revision &&
      this.documentSource() === document
    if (!current()) return
    if (!document) {
      this.permissionError.value = 'Open a saved local document before previewing HTML.'
      this.live.value = false
      return
    }
    this.permission ??= this.native.authorizeDocumentHTML(document, current)
    const permitted = await this.permission.catch((reason: unknown) => {
      if (current())
        this.permissionError.value = reason instanceof Error ? reason.message : String(reason)
      return false
    })
    if (!current()) return
    if (permitted) await this.native.sync(placement)
    else this.live.value = false
  }

  isOpen = () => this.live.value
  canShareText = () => !this.local && this.live.value
  canReadText = () => !this.local && this.live.value && this.status.value === 'ready'
  getSidebarViewport() {
    this.sidebarViewport ??= { ...browserViewportPreferences.value }
    return this.sidebarViewport
  }

  open() {
    this.live.value = true
  }

  invalidateDocumentHTML() {
    if (this.local) this.live.value = false
  }

  private listen(token: symbol, input: InputHandler, openLink: LinkHandler) {
    if (this.owner !== token) return undefined
    this.handlers = { input, openLink }
    this.listening ??= this.session
      .listen(
        (next) => {
          if (next === 'ready' && this.status.value === 'loading') {
            this.pageRevision++
            // Keep the previous frame during the load, then retire it and any pending decode.
            this.backdrop.clear()
          }
          this.status.value = next
        },
        (event) => this.handlers?.input(event),
        (url) => this.handlers?.openLink(url)
      )
      .catch((reason: unknown) => {
        this.listening = undefined
        throw reason
      })
    return this.listening
  }

  acquire() {
    const { session, live, status, permissionError, backdrop } = this
    const token = Symbol('canvas browser owner')
    if (this.local && this.owner !== undefined) live.value = false
    this.owner = token
    this.handlers = undefined
    return {
      session,
      live,
      status,
      permissionError,
      backdrop,
      isCurrent: () => this.owner === token,
      takeInitialWorktreeReveal: () => {
        if (this.owner !== token || !this.initialWorktreeReveal) return false
        this.initialWorktreeReveal = false
        return true
      },

      listen: (input: InputHandler, openLink: LinkHandler) => this.listen(token, input, openLink),
      release: () => {
        if (this.owner !== token) return
        this.owner = undefined
        this.handlers = undefined
        if (this.local) live.value = false
        else
          void session
            .sync(null)
            .catch((reason: unknown) => console.warn('[Canvas browser]', reason))
      }
    }
  }

  dispose() {
    this.owner = undefined
    this.handlers = undefined
    this.backdrop.dispose()
    void this.listening?.then((unlisten) => unlisten()).catch(() => undefined)
    void this.session.dispose().catch((reason: unknown) => console.warn('[Canvas browser]', reason))
  }
}
