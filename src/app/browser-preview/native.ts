import { invoke } from '@tauri-apps/api/core'
import * as v from 'valibot'

import { imageHeader } from '@open-pencil/scene-graph/images'

import { readBrowserCapture, type BrowserCapture, type BrowserCaptureScope } from './capture'
import type { PreviewViewport } from './dock'
import { validateExtractedPage, type ExtractedPage } from './dom/schema'
import { nativePreviewViewport } from './layout'
import type { BrowserPickerNative } from './picker/controller'
import { validateBrowserPicker } from './picker/schema'
import { captureBytes, previewStatusSchema } from './schema'
import type { PreviewAction, PreviewPreset, PreviewStatus } from './schema'

export interface BrowserPreviewNative {
  open(url: string, preset: PreviewPreset): Promise<PreviewStatus>
  openDocumentHtml?(address: string): Promise<PreviewStatus | null>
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

/** Serialize native surface changes so an unmount closes even a still-opening child. */
export function createBrowserPreviewNative(
  viewport: () => PreviewViewport | null,
  callNative: typeof invoke = invoke,
  exportURL?: (input: string) => string | undefined,
  documentSource?: () => string | null
) {
  let disposed = false
  let opened = false
  let capturing = false
  let pendingDocumentHtml: string | undefined
  let activeDocumentHtml: string | undefined
  let openingDocumentHtml = false
  const enqueue = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = pendingPreviewOperation.catch(() => undefined).then(operation)
    pendingPreviewOperation = next
    return next
  }
  const requireBounds = () => {
    const result = nativePreviewViewport(viewport())
    if (disposed || !result) throw new Error('The browser dock is not visible. Try again.')
    return result
  }
  const discardDocumentHtml = (requestId: string) =>
    callNative('browser_preview_discard_document_html', { requestId }).catch((reason: unknown) =>
      console.warn('[Browser preview] Could not revoke local HTML access', reason)
    )
  function revokeDocumentHtml() {
    const active = activeDocumentHtml
    const pending = pendingDocumentHtml
    pendingDocumentHtml = undefined
    activeDocumentHtml = undefined
    if (pending) void discardDocumentHtml(pending)
    if (active && active !== pending) void discardDocumentHtml(active)
    return !!active || openingDocumentHtml
  }
  async function openDocumentHtml(address: string) {
    const document = documentSource?.()
    if (!document) throw new Error('Open a saved local document before previewing HTML.')
    requireBounds()
    const requestId = crypto.randomUUID()
    pendingDocumentHtml = requestId
    const isCurrent = () =>
      !disposed && pendingDocumentHtml === requestId && documentSource?.() === document
    try {
      // Selection must not hold the shared window queue. Disposing another workspace
      // must be able to revoke the pending grant and close the child while it is open.
      const selected = v.parse(
        v.boolean(),
        await callNative('browser_preview_choose_document_html', {
          requestId,
          document,
          address
        })
      )
      if (!selected || !isCurrent()) return null
      return await enqueue(async () => {
        if (!isCurrent()) return null
        openingDocumentHtml = true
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
          activeDocumentHtml = requestId
          return status
        } finally {
          openingDocumentHtml = false
        }
      })
    } finally {
      if (pendingDocumentHtml === requestId) pendingDocumentHtml = undefined
      if (activeDocumentHtml !== requestId) await discardDocumentHtml(requestId)
    }
  }
  async function close() {
    await callNative('browser_preview_action', { action: 'close' })
    opened = false
  }
  const native: BrowserPreviewNative = {
    clearSiteData: (url) =>
      enqueue(async () => {
        requireBounds()
        if (!opened) throw new Error('Open a page before clearing its data.')
        await callNative('browser_preview_clear_site_data', { url })
      }),
    open: (url) =>
      enqueue(async () => {
        const status = v.parse(
          previewStatusSchema,
          await callNative('browser_preview_open', { url, ...requireBounds() })
        )
        opened = true
        activeDocumentHtml = undefined
        return status
      }),
    openDocumentHtml,
    status: async () =>
      opened
        ? v.parse(v.nullable(previewStatusSchema), await callNative('browser_preview_status'))
        : null,
    action: (action) => {
      if (action === 'close') {
        revokeDocumentHtml()
        return enqueue(close)
      }
      return enqueue(() => callNative('browser_preview_action', { action }))
    },
    resize: () => enqueue(() => callNative('browser_preview_resize', { ...requireBounds() })),
    capture: (url, scope = 'visible') =>
      enqueue(async () => {
        requireBounds()
        if (!opened) throw new Error('Open a page before capturing a screenshot.')
        const requestId = crypto.randomUUID()
        capturing = true
        try {
          return readBrowserCapture(
            await callNative('browser_preview_screenshot', {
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
        if (disposed || !opened) throw new Error('Open a page before preparing its backdrop.')
        capturing = true
        try {
          const bytes = captureBytes(await callNative('browser_preview_backdrop', { url }))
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
          await callNative('browser_preview_extract', {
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
      requireBounds()
      if (!opened) throw new Error('Open a page before selecting an element.')
      const requestId = crypto.randomUUID()
      return validateBrowserPicker(
        await callNative('browser_preview_picker', {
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
  return {
    native,
    picker,
    invalidateDocumentHtml: () => {
      if (revokeDocumentHtml())
        void enqueue(close).catch((reason: unknown) =>
          console.warn('[Browser preview] Could not close the local HTML page', reason)
        )
    },
    syncBounds: () =>
      enqueue(async () => {
        if (!disposed) {
          const current = nativePreviewViewport(viewport())
          await callNative('browser_preview_layout', current ? { ...current } : { bounds: null })
        }
      }),
    dispose: () => {
      disposed = true
      const wasDocumentHtml = revokeDocumentHtml()
      // Cancellation bypasses the queue held by the in-flight tiled capture.
      if (capturing)
        void callNative('browser_preview_action', { action: 'cancelcapture' }).catch(
          (reason: unknown) => console.warn('[Browser preview] Could not cancel capture', reason)
        )
      return enqueue(async () => {
        try {
          return wasDocumentHtml ? null : await native.status()
        } finally {
          await close()
        }
      })
    }
  }
}
