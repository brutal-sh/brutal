import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'

import { PREVIEW_PRESETS, type PreviewPreset } from './schema'

export const MIN_FIXED_PREVIEW_ZOOM = 0.1

export interface PreviewViewport {
  bounds: Rect
  layoutOrigin?: Vector
  zoom: number
  viewport: { width: number; height: number }
}

/** CSS pixels and Tauri logical pixels share the main webview's unzoomed coordinate space. */
export function previewDockViewport({
  rect,
  preset,
  windowWidth,
  windowHeight,
  zoom
}: {
  rect: Rect
  preset: PreviewPreset['value']
  windowWidth: number
  windowHeight: number
  zoom: number
}): PreviewViewport | null {
  if (
    ![rect.x, rect.y, rect.width, rect.height, windowWidth, windowHeight, zoom].every(
      Number.isFinite
    )
  )
    return null
  const availableWidth = Math.floor(Math.min(rect.width, windowWidth - rect.x, 1920))
  const height = Math.floor(Math.min(rect.height, windowHeight - rect.y, 1200))
  if (rect.x < 0 || rect.y < 0 || availableWidth < 1 || height < 1) return null
  if (preset === 'desktop')
    return {
      bounds: { x: Math.floor(rect.x), y: Math.floor(rect.y), width: availableWidth, height },
      zoom: Math.min(1.5, Math.max(0.25, zoom)),
      viewport: {
        width: Math.floor(availableWidth / Math.min(1.5, Math.max(0.25, zoom))),
        height: Math.floor(height / Math.min(1.5, Math.max(0.25, zoom)))
      }
    }
  return fixedViewport(rect, preset, availableWidth, height)
}

function fixedViewport(
  rect: Rect,
  preset: PreviewPreset['value'],
  availableWidth: number,
  height: number
): PreviewViewport | null {
  const device = PREVIEW_PRESETS.find((item) => item.value === preset)
  if (!device || availableWidth <= 16 || height <= 16) return null
  const fit = Math.min((availableWidth - 16) / device.width, (height - 16) / device.height)
  if (fit < MIN_FIXED_PREVIEW_ZOOM) return null
  const width = device.width * fit
  const fittedHeight = device.height * fit
  return {
    layoutOrigin: { x: rect.x, y: rect.y },
    bounds: {
      x: rect.x + (availableWidth - width) / 2,
      y: rect.y + (height - fittedHeight) / 2,
      width,
      height: fittedHeight
    },
    zoom: fit,
    viewport: { width: device.width, height: device.height }
  }
}

/** Native views sit above HTML portals, so hide while the editor owns an open overlay. */
export function hasPreviewOverlay(except?: 'browser-presentation'): boolean {
  const selector = '[data-dismissable-layer]:not([data-state="closed"])'
  return !!document.querySelector(except ? `${selector}:not([data-${except}])` : selector)
}

export function hasDockPreviewOverlay(viewport: PreviewViewport | null): boolean {
  if (hasPreviewOverlay() || document.querySelector('[data-native-overlay]')) return true
  if (!viewport) return false
  const { x, y, width, height } = viewport.bounds
  return previewNotificationBounds().some(
    (box) =>
      box.x < x + width && box.x + box.width > x && box.y < y + height && box.y + box.height > y
  )
}

/** Transient editor notifications in window coordinates, above native browser content. */
export function previewNotificationBounds(): Rect[] {
  return Array.from(
    document.querySelectorAll('[data-slot="toast"][data-state="open"]'),
    (toast) => {
      const { x, y, width, height } = toast.getBoundingClientRect()
      return { x, y, width, height }
    }
  ).filter(({ width, height }) => width > 0 && height > 0)
}

export function hasPreparedPreviewPopup(): boolean {
  return !!document.querySelector('[data-browser-preview-popup][data-state="open"]')
}
