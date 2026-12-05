import type { InjectionKey } from 'vue'

export const toggleBrowserPreviewKey: InjectionKey<() => void> = Symbol('toggle-browser-preview')
export const openCanvasBrowserSidebarKey: InjectionKey<(id: string) => void> = Symbol(
  'open-canvas-browser-sidebar'
)
export const openBrowserExportKey: InjectionKey<(path: string) => Promise<void>> =
  Symbol('open-browser-export')

interface BrowserPreviewPage {
  url: string
  closing: Promise<void>
}

export interface BrowserPreviewSession extends BrowserPreviewPage {
  preset: string
  zoom: number
  /** This workspace's clip height in editor CSS pixels; never a browsing preference. */
  clipHeight?: number | null
  exportURLs: Set<string>
}

const documentPages = new WeakMap<object, BrowserPreviewPage>()

export function browserPreviewPage(owner: object): BrowserPreviewPage {
  const existing = documentPages.get(owner)
  if (existing) return existing
  const page = { url: '', closing: Promise.resolve() }
  documentPages.set(owner, page)
  return page
}
