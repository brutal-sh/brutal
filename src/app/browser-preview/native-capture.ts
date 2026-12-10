import { imageHeader } from '@open-pencil/scene-graph/images'

import { appPreferences } from '@/app/settings/preferences/store'

import { readBrowserCapture, type BrowserCaptureScope } from './capture'
import { validateExtractedPage } from './dom/schema'
import type { PreviewWindow } from './native'
import type { BrowserPickerNative } from './picker/controller'
import { validateBrowserPicker } from './picker/schema'
import { captureBytes } from './schema'

export class PreviewCapture {
  constructor(
    private readonly preview: PreviewWindow,
    private readonly exportURL?: (input: string) => string | undefined
  ) {}

  capture = (url: string, scope: BrowserCaptureScope = 'visible') =>
    this.preview.enqueue(async () => {
      this.preview.requireBounds()
      if (!this.preview.isOpen()) throw new Error('Open a page before capturing a screenshot.')
      const requestId = crypto.randomUUID()
      this.preview.capturing = true
      try {
        return readBrowserCapture(
          await this.preview.previewCall('browser_preview_screenshot', {
            url,
            requestId,
            scope
          }),
          requestId,
          url
        )
      } finally {
        this.preview.capturing = false
      }
    })

  backdrop = (url: string) =>
    this.preview.enqueue(async () => {
      // Editor overlays hide the native view before requesting their read-only frame.
      if (!this.preview.isOpen()) throw new Error('Open a page before preparing its backdrop.')
      this.preview.capturing = true
      try {
        const bytes = captureBytes(
          await this.preview.previewCall('browser_preview_backdrop', { url })
        )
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
        this.preview.capturing = false
      }
    })

  extract = (url: string, selected = false) =>
    this.preview.enqueue(async () => {
      const requestId = crypto.randomUUID()
      const includeMetadata = appPreferences.value.browser.includeImportMetadata
      const input: Record<string, unknown> = { url, requestId }
      if (selected) input.selected = true
      if (includeMetadata) input.includeMetadata = includeMetadata
      return validateExtractedPage(
        await this.preview.previewCall('browser_preview_extract', input),
        requestId,
        url,
        this.exportURL?.(url),
        includeMetadata
      )
    })

  picker: BrowserPickerNative = (url, action, index) =>
    this.preview.enqueue(async () => {
      // The dock can yield its surface to a menu while this passive read is queued.
      if (
        action === 'read' &&
        this.preview.isCurrent() &&
        this.preview.isOpen() &&
        this.preview.viewport() === null
      )
        return null
      this.preview.requireBounds()
      if (!this.preview.isOpen()) throw new Error('Open a page before selecting an element.')
      const requestId = crypto.randomUUID()
      return validateBrowserPicker(
        await this.preview.previewCall('browser_preview_picker', {
          url,
          requestId,
          action,
          index
        }),
        requestId,
        url,
        this.exportURL?.(url)
      )
    })
}
