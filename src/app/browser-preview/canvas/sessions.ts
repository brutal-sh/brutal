import { ref, shallowReactive, shallowRef } from 'vue'

import { getNodeEditCapability, type Editor } from '@open-pencil/core'
import {
  isDocumentRelativeBrowserAddress,
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData
} from '@open-pencil/scene-graph/plugin-data'

import { previewInputURL, type PreviewSearchEngine } from '@/app/browser-preview/schema'

import { BrowserEntry, type SidebarViewport } from './entry'
import {
  canPlaceCanvasBrowser,
  createCanvasBrowserSession,
  supportsCanvasBrowsers,
  withBrowserStartURL,
  type CanvasBrowserPlacement,
  type CanvasBrowserSession
} from './layers'

type TextImport = {
  browserId: string
  session: CanvasBrowserSession
  sourceURL: string
  before: string
}

export interface CanvasBrowserSidebar {
  id: string
  session: CanvasBrowserSession
  viewport: SidebarViewport
  isCurrent(): boolean
  sync(placement: CanvasBrowserPlacement | null): Promise<unknown>
}

/** An editor owns its live views even when its canvas or active page is unmounted. */
export function createCanvasBrowserPool(editor: Editor) {
  return new CanvasBrowserPool(editor)
}

class CanvasBrowserPool {
  private readonly entries = new Map<string, BrowserEntry>()
  readonly generation = ref(0)
  readonly focusedId = shallowRef<string>()
  readonly presentedIds = ref<readonly string[]>([])
  readonly sidebar = shallowRef<CanvasBrowserSidebar | null>(null)
  private readonly textImports = shallowReactive(new Map<string, TextImport>())
  private cancelPicker: ((source?: 'editor-escape') => boolean) | undefined
  private frameBrowserSelection: (() => boolean) | undefined
  private documentSource: (() => string | null) | undefined
  private hidingForTabClose = false

  private readonly subscriptions
  constructor(private readonly editor: Editor) {
    this.subscriptions = supportsCanvasBrowsers
      ? [
          editor.onEditorEvent('node:deleted', this.close),
          editor.onEditorEvent('node:updated', (id, changes) => {
            const entry = this.entries.get(id)
            if (entry && changes.pluginData) {
              const url = readPluginData(
                changes.pluginData,
                OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl
              )
              if (entry.url === url) return
              const keepOpen =
                entry.isOpen() &&
                !entry.session.worktree &&
                !isDocumentRelativeBrowserAddress(entry.url)
              this.close(id)
              if (
                keepOpen &&
                url &&
                !isDocumentRelativeBrowserAddress(url) &&
                canPlaceCanvasBrowser(url)
              ) {
                const viewport = readPluginData(
                  changes.pluginData,
                  OPEN_PENCIL_PLUGIN_DATA.canvasBrowserViewport
                )
                const session = createCanvasBrowserSession(url, undefined, viewport)
                this.setEntry(id, new BrowserEntry(url, this.getDocumentSource, session))
              }
            }
          }),
          editor.onEditorEvent('graph:replaced', this.reset)
        ]
      : []
  }

  invalidateDocumentHTML = () => {
    for (const entry of this.entries.values()) entry.invalidateDocumentHTML()
  }

  private readonly getDocumentSource = () => this.documentSource?.() ?? null

  closeSidebar = () => {
    const current = this.sidebar.value
    if (!current) return
    void current.session
      .preview('browser_preview_action', { action: 'cancelcapture' })
      .catch((reason: unknown) => console.warn('[Browser sidebar]', reason))
    void current.session
      .sync(null)
      .catch((reason: unknown) => console.warn('[Browser sidebar]', reason))
    this.sidebar.value = null
  }

  openSidebar = (id: string) => {
    const entry = this.entries.get(id)
    if (!entry || !supportsCanvasBrowsers) return false
    if (this.sidebar.value?.id === id) return true
    this.closeSidebar()
    this.cancelPicker?.()
    const binding: CanvasBrowserSidebar = {
      id,
      session: entry.session,
      viewport: entry.getSidebarViewport(),
      isCurrent: () => this.sidebar.value === binding,
      sync: (placement) => (binding.isCurrent() ? entry.session.sync(placement) : Promise.resolve())
    }
    this.sidebar.value = binding
    entry.open()
    void binding.sync(null).catch((reason: unknown) => console.warn('[Browser sidebar]', reason))
    return true
  }

  private close = (id: string) => {
    if (this.focusedId.value === id) this.focusedId.value = undefined
    if (this.sidebar.value?.id === id) this.closeSidebar()
    const entry = this.entries.get(id)
    if (!entry) return
    this.entries.delete(id)
    for (const [nodeId, source] of this.textImports) {
      if (source.browserId === id) this.textImports.delete(nodeId)
    }
    entry.dispose()
  }

  private reset = () => {
    this.presentedIds.value = []
    for (const id of this.entries.keys()) this.close(id)
    this.textImports.clear()
    this.generation.value++
  }

  private setEntry = (id: string, entry: BrowserEntry) => {
    this.entries.set(id, entry)
    if (this.hidingForTabClose) {
      void entry.session
        .hideForTabClose()
        .catch((reason: unknown) => console.warn('[Canvas browser]', reason))
    }
    return entry
  }

  canEditAddress = (id: string) => {
    const node = this.editor.graph.getNode(id)
    const url = readPluginData(node?.pluginData, OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl)
    return (
      !!node &&
      !!url &&
      canPlaceCanvasBrowser(url) &&
      !this.editor.state.readOnly &&
      !isDocumentRelativeBrowserAddress(url) &&
      !this.entries.get(id)?.session.worktree &&
      getNodeEditCapability(this.editor.graph, id).editable
    )
  }

  setAddress = (id: string, input: string, searchEngine: PreviewSearchEngine) => {
    const node = this.editor.graph.getNode(id)
    if (!node || !this.canEditAddress(id)) return
    const address = previewInputURL(input, searchEngine)
    const pluginData = withBrowserStartURL(node.pluginData, address)
    if (pluginData === node.pluginData) return
    this.editor.updateNodeWithUndo(id, { pluginData }, 'Set browser start URL')
  }

  hasLiveTextTarget = (id: string) => this.entries.get(id)?.canShareText() ?? false

  shareTextReader = (id: string) => {
    const entry = this.entries.get(id)
    if (!entry?.canShareText()) return undefined
    const revision = entry.pageRevision
    const current = () => this.entries.get(id) === entry && entry.pageRevision === revision
    return async () => {
      if (!current()) throw new Error('The shared browser changed. Share the current view again.')
      if (!entry.canReadText())
        throw new Error('Resume the shared browser and let it finish loading.')
      const text = await entry.session.readText()
      if (!current() || !entry.canReadText()) {
        throw new Error('The shared browser changed. Share the current view again.')
      }
      return text
    }
  }

  recordTextImport = (
    browserId: string,
    session: CanvasBrowserSession,
    sourceURL: string,
    ids: string[]
  ) => {
    if (!session.worktree || this.entries.get(browserId)?.session !== session) return
    const pending = [...ids]
    const visited = new Set<string>()
    for (const id of pending) {
      if (visited.has(id)) continue
      visited.add(id)
      const node = this.editor.graph.getNode(id)
      if (!node) continue
      if (node.type === 'TEXT' && node.text.trim())
        this.textImports.set(id, { browserId, session, sourceURL, before: node.text })
      pending.push(...node.childIds)
    }
  }

  textSource = (id: string) => {
    // Deletion can be undone with the same node ID. Keep its origin until the browser closes.
    const source = this.textImports.get(id)
    if (
      source &&
      this.entries.get(source.browserId)?.session === source.session &&
      this.editor.graph.getNode(id)?.type === 'TEXT'
    )
      return source
    return undefined
  }

  acceptTextChange = (id: string, source: TextImport, after: string) => {
    if (this.textImports.get(id) === source) this.textImports.set(id, { ...source, before: after })
  }

  registerDocumentSource = (source: () => string | null) => {
    if (this.documentSource) this.invalidateDocumentHTML()
    this.documentSource = source
    return () => {
      if (this.documentSource !== source) return
      this.documentSource = undefined
      this.invalidateDocumentHTML()
    }
  }

  registerPickerCancel = (cancel: (source?: 'editor-escape') => boolean) => {
    this.cancelPicker = cancel
    return () => {
      if (this.cancelPicker === cancel) this.cancelPicker = undefined
    }
  }

  cancelActivePicker = (source?: 'editor-escape') => {
    return this.cancelPicker?.(source) ?? false
  }

  registerSelectionFraming = (frame: () => boolean) => {
    this.frameBrowserSelection = frame
    return () => {
      if (this.frameBrowserSelection === frame) this.frameBrowserSelection = undefined
    }
  }

  frameSelection = () => {
    return this.frameBrowserSelection?.() ?? false
  }

  hideForTabClose = () => {
    if (!this.entries.size) return undefined
    this.hidingForTabClose = true
    return Promise.all(
      Array.from(this.entries.values(), ({ session }) => session.hideForTabClose())
    )
  }

  resumeAfterTabCloseCancelled = () => {
    if (!this.hidingForTabClose) return
    this.hidingForTabClose = false
    for (const { session } of this.entries.values()) {
      void session
        .resumeAfterTabCloseCancelled()
        .catch((reason: unknown) => console.warn('[Canvas browser]', reason))
    }
  }

  adopt = (id: string, url: string, session: CanvasBrowserSession) => {
    this.close(id)
    this.setEntry(id, new BrowserEntry(url, this.getDocumentSource, session))
  }

  acquire = (id: string, url: string) => {
    const existing = this.entries.get(id)
    if (existing?.url === url) return existing.acquire()
    this.close(id)
    const savedViewport = readPluginData(
      this.editor.graph.getNode(id)?.pluginData,
      OPEN_PENCIL_PLUGIN_DATA.canvasBrowserViewport
    )
    return this.setEntry(
      id,
      new BrowserEntry(url, this.getDocumentSource, undefined, savedViewport)
    ).acquire()
  }

  dispose = () => {
    this.cancelPicker = undefined
    this.frameBrowserSelection = undefined
    for (const stop of this.subscriptions) stop()
    this.reset()
  }
}
