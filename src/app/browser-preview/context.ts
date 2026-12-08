import type { InjectionKey } from 'vue'

export const toggleBrowserPreviewKey: InjectionKey<() => void> = Symbol('toggle-browser-preview')
export const openCanvasBrowserSidebarKey: InjectionKey<(id: string) => void> = Symbol(
  'open-canvas-browser-sidebar'
)
export const openBrowserExportKey: InjectionKey<(path: string) => Promise<void>> =
  Symbol('open-browser-export')

export const openChatWebLinkKey: InjectionKey<
  (url: string, trigger: HTMLAnchorElement) => boolean
> = Symbol('open-chat-web-link')

interface BrowserPreviewPage {
  url: string
  closing: Promise<void>
}

interface DocumentBrowserPage extends BrowserPreviewPage {
  readonly id: string
  retired: boolean
  forgetNative?: () => Promise<void>
}

export interface BrowserPreviewSession extends BrowserPreviewPage {
  preset: string
  zoom: number
  /** This workspace's clip height in editor CSS pixels; never a browsing preference. */
  clipHeight?: number | null
  exportURLs: Set<string>
  dockSession?: () => string | undefined
}

const documentPages = new WeakMap<object, DocumentBrowserPage>()

export function browserPreviewPage(owner: object): DocumentBrowserPage {
  const existing = documentPages.get(owner)
  if (existing) return existing
  const page = { id: crypto.randomUUID(), url: '', closing: Promise.resolve(), retired: false }
  documentPages.set(owner, page)
  return page
}

export function retireBrowserPreviewPage(owner: object): void {
  const page = documentPages.get(owner)
  if (!page) return
  page.retired = true
  const forgetNative = page.forgetNative
  if (forgetNative)
    void page.closing
      .then(forgetNative)
      .catch((reason: unknown) =>
        console.warn('[Browser preview] Could not release the dock snapshot', reason)
      )
}
