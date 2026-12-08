import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import * as v from 'valibot'

import { imageHeader } from '@open-pencil/scene-graph/images'

import type { CanvasBrowserPreviewCommand } from './canvas/layers'
import type { CanvasBrowserSidebar } from './canvas/sessions'
import { readBrowserCapture, type BrowserCapture, type BrowserCaptureScope } from './capture'
import type { PreviewViewport } from './dock'
import { chooseDocumentHTML, discardDocumentHTML } from './document-html'
import { validateExtractedPage, type ExtractedPage } from './dom/schema'
import { nativePreviewViewport } from './layout'
import type { BrowserPickerNative } from './picker/controller'
import { validateBrowserPicker } from './picker/schema'
import {
  captureDockRestart,
  saveDockRestart,
  trackDockRestartRetirement,
  type DockRestartHistory
} from './restart/storage'
import { captureBytes, previewStatusSchema } from './schema'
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

/** Serialize native surface changes so an unmount closes even a still-opening child. */
export function createBrowserPreviewNative(
  viewport: () => PreviewViewport | null,
  callNative: typeof invoke = invoke,
  exportURL?: (input: string) => string | undefined,
  documentSource?: () => string | null,
  sidebar?: CanvasBrowserSidebar,
  dockSession?: () => string | undefined
) {
  let disposed = false
  let opened = false
  let capturing = false
  let pendingDocumentHTML: string | undefined
  let activeDocumentHTML: string | undefined
  let openingDocumentHTML = false
  let restart: DockRestartHistory | undefined
  const enqueue = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = pendingPreviewOperation.catch(() => undefined).then(operation)
    pendingPreviewOperation = next
    return next
  }
  const isCurrent = () => !disposed && (sidebar?.isCurrent() ?? true)
  const isOpen = () => sidebar?.isCurrent() ?? opened
  const previewCall = (command: CanvasBrowserPreviewCommand, input?: Record<string, unknown>) => {
    if (!isCurrent()) return Promise.reject(new Error('The browser preview closed.'))
    return sidebar ? sidebar.session.preview(command, input) : callNative(command, input)
  }
  async function currentStatus() {
    return isOpen()
      ? v.parse(v.nullable(previewStatusSchema), await previewCall('browser_preview_status'))
      : null
  }
  async function navigateSidebar(url: string) {
    if (!sidebar?.isCurrent() || disposed) throw new Error('The browser sidebar closed.')
    requireBounds()
    await sidebar.session.navigate(url)
    return currentStatus()
  }
  async function openSidebarDocumentHTML(address: string) {
    const document = documentSource?.()
    if (!document) throw new Error('Open a saved local document before previewing HTML.')
    if (!sidebar) throw new Error('The browser sidebar closed.')
    requireBounds()
    const current = () => isCurrent() && documentSource?.() === document
    const started = await sidebar.session.navigateDocumentHTML(document, address, current)
    return started && current() ? currentStatus() : null
  }
  const requireBounds = () => {
    const result = nativePreviewViewport(viewport())
    if (!isCurrent() || !result) throw new Error('The browser dock is not visible. Try again.')
    return result
  }
  const discard = (requestId: string) =>
    discardDocumentHTML(callNative, requestId).catch((reason: unknown) =>
      console.warn('[Browser preview] Could not revoke local HTML access', reason)
    )
  function revokeDocumentHTML() {
    const active = activeDocumentHTML
    const pending = pendingDocumentHTML
    pendingDocumentHTML = undefined
    activeDocumentHTML = undefined
    if (pending) void discard(pending)
    if (active && active !== pending) void discard(active)
    return !!active || openingDocumentHTML
  }
  async function openDocumentHTML(address: string) {
    const document = documentSource?.()
    if (!document) throw new Error('Open a saved local document before previewing HTML.')
    requireBounds()
    const requestId = crypto.randomUUID()
    pendingDocumentHTML = requestId
    const isCurrent = () =>
      !disposed && pendingDocumentHTML === requestId && documentSource?.() === document
    try {
      // Selection must not hold the shared window queue. Disposing another workspace
      // must be able to revoke the pending grant and close the child while it is open.
      const selected = await chooseDocumentHTML(callNative, requestId, document, address)
      if (!selected || !isCurrent()) return null
      return await enqueue(async () => {
        if (!isCurrent()) return null
        openingDocumentHTML = true
        try {
          const status = v.parse(
            previewStatusSchema,
            await callNative('browser_preview_open_document_html', {
              requestId,
              ...requireBounds()
            })
          )
          opened = true
          if (!isCurrent()) return null
          activeDocumentHTML = requestId
          return status
        } finally {
          openingDocumentHTML = false
        }
      })
    } finally {
      if (pendingDocumentHTML === requestId) pendingDocumentHTML = undefined
      if (activeDocumentHTML !== requestId) await discard(requestId)
    }
  }
  async function close(suspend = false) {
    const id = dockSession?.()
    await callNative('browser_preview_action', {
      action: suspend && id ? 'suspend' : 'close',
      ...(id ? { dockSession: id } : {})
    })
    opened = false
  }
  const native: BrowserPreviewNative = {
    clearSiteData: (url) =>
      enqueue(async () => {
        requireBounds()
        if (sidebar)
          throw new Error('Return this browser to the canvas before opening a fresh page.')
        if (!opened) throw new Error('Open a page before clearing its data.')
        await callNative('browser_preview_clear_site_data', { url })
      }),
    open: (url) =>
      enqueue(async () => {
        if (sidebar) return navigateSidebar(url)
        const id = dockSession?.()
        const history =
          !opened && restart?.entries[restart.index]?.url === url ? restart : undefined
        restart = undefined
        const options: Record<string, unknown> = { url, ...requireBounds() }
        if (id) options.dockSession = id
        if (history) options.restartHistory = history
        const status = v.parse(
          previewStatusSchema,
          await callNative('browser_preview_open', options)
        )
        opened = true
        activeDocumentHTML = undefined
        return status
      }),
    openDocumentHTML: sidebar ? openSidebarDocumentHTML : openDocumentHTML,
    status: currentStatus,
    action: (action) => {
      if (sidebar)
        return enqueue(async () => {
          if (!isCurrent()) return
          if (action === 'close') throw new Error('Return this browser to the canvas.')
          await sidebar.session.action(action)
        })
      if (action === 'close') {
        revokeDocumentHTML()
        return enqueue(() => close())
      }
      return enqueue(() => callNative('browser_preview_action', { action }))
    },
    resize: () =>
      enqueue(async () => {
        const current = requireBounds()
        if (sidebar) await sidebar.sync({ bounds: current.bounds, viewport: current.viewport })
        else await callNative('browser_preview_resize', { ...current })
      }),
    capture: (url, scope = 'visible') =>
      enqueue(async () => {
        requireBounds()
        if (!isOpen()) throw new Error('Open a page before capturing a screenshot.')
        const requestId = crypto.randomUUID()
        capturing = true
        try {
          return readBrowserCapture(
            await previewCall('browser_preview_screenshot', {
              url,
              requestId,
              scope
            }),
            requestId,
            url
          )
        } finally {
          capturing = false
        }
      }),
    backdrop: (url) =>
      enqueue(async () => {
        // Editor overlays hide the native view before requesting their read-only frame.
        if (!isOpen()) throw new Error('Open a page before preparing its backdrop.')
        capturing = true
        try {
          const bytes = captureBytes(await previewCall('browser_preview_backdrop', { url }))
          const header = imageHeader(bytes)
          if (
            !header ||
            header.width < 1 ||
            header.height < 1 ||
            header.width * header.height > 16_000_000
          )
            throw new Error('The browser returned invalid frame dimensions.')
          return bytes
        } finally {
          capturing = false
        }
      }),
    extract: (url, selected = false) =>
      enqueue(async () => {
        const requestId = crypto.randomUUID()
        return validateExtractedPage(
          await previewCall('browser_preview_extract', {
            url,
            requestId,
            ...(selected ? { selected: true } : {})
          }),
          requestId,
          url,
          exportURL?.(url)
        )
      })
  }
  const picker: BrowserPickerNative = (url, action, index) =>
    enqueue(async () => {
      // The dock can yield its surface to a menu while this passive read is queued.
      if (action === 'read' && isCurrent() && isOpen() && viewport() === null) return null
      requireBounds()
      if (!isOpen()) throw new Error('Open a page before selecting an element.')
      const requestId = crypto.randomUUID()
      return validateBrowserPicker(
        await previewCall('browser_preview_picker', {
          url,
          requestId,
          action,
          index
        }),
        requestId,
        url,
        exportURL?.(url)
      )
    })
  async function checkpoint(document: string, local = !!activeDocumentHTML) {
    if (!opened || openingDocumentHTML) return
    saveDockRestart(document, local ? null : await captureDockRestart(callNative))
  }
  return {
    native,
    picker,
    listenForPageLoad: (refresh: () => void) => listen('browser-preview:page-loaded', refresh),
    restoreRestart: (position: typeof restart) => {
      restart = position
    },
    checkpointRestart: checkpoint,
    invalidateDocumentHTML: () => {
      if (revokeDocumentHTML())
        void enqueue(close).catch((reason: unknown) =>
          console.warn('[Browser preview] Could not close the local HTML page', reason)
        )
    },
    syncBounds: () =>
      enqueue(async () => {
        if (!isCurrent()) return null
        const current = nativePreviewViewport(viewport())
        if (sidebar) {
          await sidebar.sync(current && { bounds: current.bounds, viewport: current.viewport })
          return null
        }
        const result = await callNative(
          'browser_preview_layout',
          current ? { ...current } : { bounds: null }
        )
        return v.parse(v.nullable(v.string()), result)
      }),
    dispose: (restartDocument?: Promise<string | null>) => {
      disposed = true
      if (sidebar) return sidebar.session.cancelDocumentHTMLNavigation().then(() => null)
      const wasDocumentHTML = revokeDocumentHTML()
      // Cancellation bypasses the queue held by the in-flight tiled capture.
      if (capturing)
        void callNative('browser_preview_action', { action: 'cancelcapture' }).catch(
          (reason: unknown) => console.warn('[Browser preview] Could not cancel capture', reason)
        )
      const retirement = enqueue(async () => {
        try {
          const key = await restartDocument
          if (key && dockSession?.()) {
            await checkpoint(key, wasDocumentHTML).catch((reason: unknown) =>
              console.warn('[Browser preview] Could not retain the restart position', reason)
            )
          }
          return wasDocumentHTML || !opened
            ? null
            : v.parse(v.nullable(previewStatusSchema), await callNative('browser_preview_status'))
        } finally {
          await close(opened && !wasDocumentHTML)
        }
      })
      return restartDocument ? trackDockRestartRetirement(retirement) : retirement
    }
  }
}
