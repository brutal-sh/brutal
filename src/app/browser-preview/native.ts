import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import * as v from 'valibot'

import type { CanvasBrowserPreviewCommand } from './canvas/layers'
import type { CanvasBrowserSidebar } from './canvas/sessions'
import type { BrowserCapture, BrowserCaptureScope } from './capture'
import type { PreviewViewport } from './dock'
import { chooseDocumentHTML, discardDocumentHTML } from './document-html'
import type { ExtractedPage } from './dom/schema'
import { nativePreviewViewport } from './layout'
import { PreviewCapture } from './native-capture'
import { captureDockRestart, saveDockRestart, type DockRestartHistory } from './restart/storage'
import { previewStatusSchema } from './schema'
import type { PreviewAction, PreviewPreset, PreviewStatus } from './schema'

export interface BrowserPreviewNative {
  open(url: string, preset: PreviewPreset): Promise<PreviewStatus | null>
  openDocumentHTML?(address: string): Promise<PreviewStatus | null>
  status(): Promise<PreviewStatus | null>
  action(action: PreviewAction): Promise<void>
  resize(preset: PreviewPreset): Promise<void>
  capture(url: string, scope?: BrowserCaptureScope): Promise<BrowserCapture>
  backdrop(url: string): Promise<Uint8Array<ArrayBuffer>>
  clearSiteData(url: string): Promise<void>
  extract(url: string, selected?: boolean): Promise<ExtractedPage>
}

let pendingPreviewOperation: Promise<unknown> = Promise.resolve()

export async function authorizeBrowserExport(path: string): Promise<string> {
  return v.parse(v.string(), await invoke('authorize_browser_export', { path }))
}

export async function openBrowserExportExternally(url: string, folder = false): Promise<void> {
  await invoke('browser_preview_open_export', { url, folder })
}

export async function forgetBrowserPreview(dockSession: string): Promise<void> {
  await invoke('browser_preview_action', { action: 'forget', dockSession })
}

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const next = pendingPreviewOperation.catch(() => undefined).then(operation)
  pendingPreviewOperation = next
  return next
}

/** Serialize native surface changes so an unmount closes even a still-opening child. */
export function createBrowserPreviewNative(
  viewport: () => PreviewViewport | null,
  callNative: typeof invoke = invoke,
  exportURL?: (input: string) => string | undefined,
  documentSource?: () => string | null,
  sidebar?: CanvasBrowserSidebar,
  dockSession?: () => string | undefined
) {
  const preview = new PreviewWindow(viewport, callNative, documentSource, sidebar, dockSession)
  const capture = new PreviewCapture(preview, exportURL)
  const native: BrowserPreviewNative = {
    clearSiteData: preview.clearSiteData,
    open: preview.open,
    openDocumentHTML: sidebar ? preview.openSidebarDocumentHTML : preview.openDocumentHTML,
    status: preview.currentStatus,
    action: preview.action,
    resize: preview.resize,
    capture: capture.capture,
    backdrop: capture.backdrop,
    extract: capture.extract
  }

  return {
    native,
    picker: capture.picker,
    listenForPageLoad: (refresh: () => void) => listen('browser-preview:page-loaded', refresh),

    restoreRestart: (position: DockRestartHistory | undefined) => {
      preview.restart = position
    },
    checkpointRestart: preview.checkpoint,
    invalidateDocumentHTML: preview.invalidateDocumentHTML,
    syncBounds: preview.syncBounds,
    dispose: preview.dispose
  }
}

export class PreviewWindow {
  constructor(
    readonly viewport: () => PreviewViewport | null,
    readonly callNative: typeof invoke,
    private readonly documentSource?: () => string | null,
    private readonly sidebar?: CanvasBrowserSidebar,
    private readonly dockSession?: () => string | undefined
  ) {}

  readonly enqueue = enqueue
  private disposed = false
  private opened = false
  capturing = false
  private pendingDocumentHTML: string | undefined
  private activeDocumentHTML: string | undefined
  private openingDocumentHTML = false
  restart: DockRestartHistory | undefined

  isCurrent = () => !this.disposed && (this.sidebar?.isCurrent() ?? true)

  isOpen = () => this.sidebar?.isCurrent() ?? this.opened

  previewCall = (command: CanvasBrowserPreviewCommand, input?: Record<string, unknown>) => {
    if (!this.isCurrent()) return Promise.reject(new Error('The browser preview closed.'))
    return this.sidebar
      ? this.sidebar.session.preview(command, input)
      : this.callNative(command, input)
  }

  currentStatus = async () => {
    return this.isOpen()
      ? v.parse(v.nullable(previewStatusSchema), await this.previewCall('browser_preview_status'))
      : null
  }

  navigateSidebar = async (url: string) => {
    if (!this.sidebar?.isCurrent() || this.disposed) throw new Error('The browser sidebar closed.')
    this.requireBounds()
    await this.sidebar.session.navigate(url)
    return this.currentStatus()
  }

  openSidebarDocumentHTML = async (address: string) => {
    const document = this.documentSource?.()
    if (!document) throw new Error('Open a saved local document before previewing HTML.')
    if (!this.sidebar) throw new Error('The browser sidebar closed.')
    this.requireBounds()
    const current = () => this.isCurrent() && this.documentSource?.() === document
    const started = await this.sidebar.session.navigateDocumentHTML(document, address, current)
    return started && current() ? this.currentStatus() : null
  }

  requireBounds = () => {
    const result = nativePreviewViewport(this.viewport())
    if (!this.isCurrent() || !result) throw new Error('The browser dock is not visible. Try again.')
    return result
  }

  discard = (requestId: string) =>
    discardDocumentHTML(this.callNative, requestId).catch((reason: unknown) =>
      console.warn('[Browser preview] Could not revoke local HTML access', reason)
    )

  revokeDocumentHTML = () => {
    const active = this.activeDocumentHTML
    const pending = this.pendingDocumentHTML
    this.pendingDocumentHTML = undefined
    this.activeDocumentHTML = undefined
    if (pending) void this.discard(pending)
    if (active && active !== pending) void this.discard(active)
    return !!active || this.openingDocumentHTML
  }

  openDocumentHTML = async (address: string) => {
    const document = this.documentSource?.()
    if (!document) throw new Error('Open a saved local document before previewing HTML.')
    this.requireBounds()
    const requestId = crypto.randomUUID()
    this.pendingDocumentHTML = requestId
    const currentRequest = () =>
      !this.disposed &&
      this.pendingDocumentHTML === requestId &&
      this.documentSource?.() === document
    try {
      // Selection must not hold the shared window queue. Disposing another workspace
      // must be able to revoke the pending grant and close the child while it is open.
      const selected = await chooseDocumentHTML(this.callNative, requestId, document, address)
      if (!selected || !currentRequest()) return null
      return await enqueue(async () => {
        if (!currentRequest()) return null
        this.openingDocumentHTML = true
        try {
          const status = v.parse(
            previewStatusSchema,
            await this.callNative('browser_preview_open_document_html', {
              requestId,
              ...this.requireBounds()
            })
          )
          this.opened = true
          if (!currentRequest()) return null
          this.activeDocumentHTML = requestId
          return status
        } finally {
          this.openingDocumentHTML = false
        }
      })
    } finally {
      if (this.pendingDocumentHTML === requestId) this.pendingDocumentHTML = undefined
      if (this.activeDocumentHTML !== requestId) await this.discard(requestId)
    }
  }

  close = async (suspend = false) => {
    const id = this.dockSession?.()
    await this.callNative('browser_preview_action', {
      action: suspend && id ? 'suspend' : 'close',
      ...(id ? { dockSession: id } : {})
    })
    this.opened = false
  }

  clearSiteData = (url: string) =>
    enqueue(async () => {
      this.requireBounds()
      if (this.sidebar)
        throw new Error('Return this browser to the canvas before opening a fresh page.')
      if (!this.opened) throw new Error('Open a page before clearing its data.')
      await this.callNative('browser_preview_clear_site_data', { url })
    })

  open = (url: string) =>
    enqueue(async () => {
      if (this.sidebar) return this.navigateSidebar(url)
      const id = this.dockSession?.()
      const history =
        !this.opened && this.restart?.entries[this.restart.index]?.url === url
          ? this.restart
          : undefined
      this.restart = undefined
      const options: Record<string, unknown> = { url, ...this.requireBounds() }
      if (id) options.dockSession = id
      if (history) options.restartHistory = history
      const status = v.parse(
        previewStatusSchema,
        await this.callNative('browser_preview_open', options)
      )
      this.opened = true
      this.activeDocumentHTML = undefined
      return status
    })

  action: BrowserPreviewNative['action'] = (action) => {
    const { sidebar } = this
    if (sidebar)
      return enqueue(async () => {
        if (!this.isCurrent()) return
        if (action === 'close') throw new Error('Return this browser to the canvas.')
        await sidebar.session.action(action)
      })
    if (action === 'close') {
      this.revokeDocumentHTML()
      return enqueue(() => this.close())
    }
    return enqueue(() => this.callNative('browser_preview_action', { action }))
  }

  resize = () =>
    enqueue(async () => {
      const current = this.requireBounds()
      if (this.sidebar)
        await this.sidebar.sync({ bounds: current.bounds, viewport: current.viewport })
      else await this.callNative('browser_preview_resize', { ...current })
    })

  checkpoint = async (document: string, local = !!this.activeDocumentHTML) => {
    if (!this.opened || this.openingDocumentHTML) return
    saveDockRestart(document, local ? null : await captureDockRestart(this.callNative))
  }

  invalidateDocumentHTML = () => {
    if (this.revokeDocumentHTML())
      void enqueue(this.close).catch((reason: unknown) =>
        console.warn('[Browser preview] Could not close the local HTML page', reason)
      )
  }

  syncBounds = () =>
    enqueue(async () => {
      if (!this.isCurrent()) return null
      const current = nativePreviewViewport(this.viewport())
      if (this.sidebar) {
        await this.sidebar.sync(current && { bounds: current.bounds, viewport: current.viewport })
        return null
      }
      const result = await this.callNative(
        'browser_preview_layout',
        current ? { ...current } : { bounds: null }
      )
      return v.parse(v.nullable(v.string()), result)
    })

  dispose = (restartDocument?: Promise<string | null>) => {
    this.disposed = true
    if (this.sidebar) return this.sidebar.session.cancelDocumentHTMLNavigation().then(() => null)
    const wasDocumentHTML = this.revokeDocumentHTML()
    // Cancellation bypasses the queue held by the in-flight tiled capture.
    if (this.capturing)
      void this.callNative('browser_preview_action', { action: 'cancelcapture' }).catch(
        (reason: unknown) => console.warn('[Browser preview] Could not cancel capture', reason)
      )
    return enqueue(async () => {
      try {
        const key = await restartDocument
        if (key && this.dockSession?.()) {
          await this.checkpoint(key, wasDocumentHTML).catch((reason: unknown) =>
            console.warn('[Browser preview] Could not retain the restart position', reason)
          )
        }
        return wasDocumentHTML || !this.opened
          ? null
          : v.parse(
              v.nullable(previewStatusSchema),
              await this.callNative('browser_preview_status')
            )
      } finally {
        await this.close(this.opened && !wasDocumentHTML)
      }
    })
  }
}
