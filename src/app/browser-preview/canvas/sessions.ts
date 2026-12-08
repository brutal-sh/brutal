import { computed, ref, shallowReactive, shallowRef } from 'vue'

import { getNodeEditCapability, type Editor } from '@open-pencil/core'
import {
  isDocumentRelativeBrowserAddress,
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'

import { createBrowserBackdrop } from '@/app/browser-preview/backdrop'
import type { BrowserPreviewSession } from '@/app/browser-preview/context'
import { browserViewportPreferences } from '@/app/browser-preview/preferences'
import {
  previewInputURL,
  type BrowserViewportPreferences,
  type CanvasBrowserInput,
  type PreviewSearchEngine
} from '@/app/browser-preview/schema'

import {
  canPlaceCanvasBrowser,
  createCanvasBrowserSession,
  supportsCanvasBrowsers,
  type CanvasBrowserPlacement,
  type CanvasBrowserSession,
  type CanvasBrowserStatus
} from './layers'

type InputHandler = (event: CanvasBrowserInput) => void
type LinkHandler = (url: string) => void
type TextImport = {
  browserId: string
  session: CanvasBrowserSession
  sourceURL: string
  before: string
}

type SidebarViewport = BrowserViewportPreferences & Pick<BrowserPreviewSession, 'clipHeight'>

export interface CanvasBrowserSidebar {
  id: string
  session: CanvasBrowserSession
  viewport: SidebarViewport
  isCurrent(): boolean
  sync(placement: CanvasBrowserPlacement | null): Promise<unknown>
}

function createEntry(
  url: string,
  documentSource: () => string | null,
  prepared?: CanvasBrowserSession
) {
  const native = prepared ?? createCanvasBrowserSession(url)
  const local = isDocumentRelativeBrowserAddress(url)
  const enabled = ref(!local && !!prepared)
  const status = ref<CanvasBrowserStatus>('loading')
  const backdrop = createBrowserBackdrop(native.captureFrame)
  let initialWorktreeReveal = !!prepared?.worktree
  let owner: symbol | undefined
  let listening: ReturnType<typeof native.listen> | undefined
  let handlers: { input: InputHandler; openLink: LinkHandler } | undefined
  let permission: Promise<boolean> | undefined
  const permissionError = ref('')
  let permissionRevision = 0
  let sidebarViewport: SidebarViewport | undefined
  let pageRevision = 0
  const live = local
    ? computed({
        get: () => enabled.value,
        set(opened: boolean) {
          if (opened === enabled.value) return
          permissionRevision++
          enabled.value = opened
          if (opened) {
            permissionError.value = ''
            status.value = 'loading'
          } else {
            permission = undefined
            backdrop.clear()
            void native
              .closeDocumentHTML()
              .catch((reason: unknown) => console.warn('[Canvas browser]', reason))
          }
        }
      })
    : enabled
  const session: CanvasBrowserSession = local
    ? {
        ...native,
        async sync(placement) {
          if (!placement || placement === 'offscreen') return native.sync(placement)
          const currentOwner = owner
          const document = documentSource()
          const revision = permissionRevision
          const current = () =>
            owner !== undefined &&
            owner === currentOwner &&
            live.value &&
            permissionRevision === revision &&
            documentSource() === document
          if (!current()) return
          if (!document) {
            permissionError.value = 'Open a saved local document before previewing HTML.'
            live.value = false
            return
          }
          permission ??= native.authorizeDocumentHTML(document, current)
          const permitted = await permission.catch((reason: unknown) => {
            if (current())
              permissionError.value = reason instanceof Error ? reason.message : String(reason)
            return false
          })
          if (!current()) return
          if (permitted) await native.sync(placement)
          else live.value = false
        }
      }
    : native

  return {
    url,
    session,
    isOpen: () => live.value,
    canShareText: () => !local && live.value,
    canReadText: () => !local && live.value && status.value === 'ready',
    get pageRevision() {
      return pageRevision
    },
    discardOlderBackdrop(previousPageRevision: number) {
      if (previousPageRevision !== pageRevision) backdrop.clear()
    },
    getSidebarViewport() {
      sidebarViewport ??= { ...browserViewportPreferences.value }
      return sidebarViewport
    },
    open() {
      live.value = true
    },
    invalidateDocumentHTML() {
      if (local) live.value = false
    },
    acquire() {
      const token = Symbol('canvas browser owner')
      if (local && owner !== undefined) live.value = false
      owner = token
      handlers = undefined
      return {
        session,
        live,
        status,
        permissionError,
        backdrop,
        isCurrent: () => owner === token,
        takeInitialWorktreeReveal() {
          if (owner !== token || !initialWorktreeReveal) return false
          initialWorktreeReveal = false
          return true
        },
        listen(input: InputHandler, openLink: LinkHandler) {
          if (owner !== token) return undefined
          handlers = { input, openLink }
          listening ??= session
            .listen(
              (next) => {
                if (next === 'ready' && status.value === 'loading') pageRevision++
                status.value = next
              },
              (event) => handlers?.input(event),
              (url) => handlers?.openLink(url)
            )
            .catch((reason: unknown) => {
              listening = undefined
              throw reason
            })
          return listening
        },
        release() {
          if (owner !== token) return
          owner = undefined
          handlers = undefined
          if (local) live.value = false
          else
            void session
              .sync(null)
              .catch((reason: unknown) => console.warn('[Canvas browser]', reason))
        }
      }
    },
    dispose() {
      owner = undefined
      handlers = undefined
      backdrop.dispose()
      void listening?.then((unlisten) => unlisten()).catch(() => undefined)
      void session.dispose().catch((reason: unknown) => console.warn('[Canvas browser]', reason))
    }
  }
}

/** An editor owns its live views even when its canvas or active page is unmounted. */
export function createCanvasBrowserPool(editor: Editor) {
  const entries = new Map<string, ReturnType<typeof createEntry>>()
  const generation = ref(0)
  const focusedId = shallowRef<string>()
  const presentedIds = ref<readonly string[]>([])
  const sidebar = shallowRef<(CanvasBrowserSidebar & { pageRevision: number }) | null>(null)
  const textImports = shallowReactive(new Map<string, TextImport>())
  let cancelPicker: ((source?: 'editor-escape') => boolean) | undefined
  let frameBrowserSelection: (() => boolean) | undefined
  let documentSource: (() => string | null) | undefined
  let hidingForTabClose = false

  function invalidateDocumentHTML() {
    for (const entry of entries.values()) entry.invalidateDocumentHTML()
  }

  const getDocumentSource = () => documentSource?.() ?? null

  function closeSidebar() {
    const current = sidebar.value
    if (!current) return
    entries.get(current.id)?.discardOlderBackdrop(current.pageRevision)
    void current.session
      .preview('browser_preview_action', { action: 'cancelcapture' })
      .catch((reason: unknown) => console.warn('[Browser sidebar]', reason))
    void current.session
      .sync(null)
      .catch((reason: unknown) => console.warn('[Browser sidebar]', reason))
    sidebar.value = null
  }

  function openSidebar(id: string) {
    const entry = entries.get(id)
    if (!entry || !supportsCanvasBrowsers) return false
    if (sidebar.value?.id === id) return true
    closeSidebar()
    cancelPicker?.()
    const binding: CanvasBrowserSidebar & { pageRevision: number } = {
      id,
      pageRevision: entry.pageRevision,
      session: entry.session,
      viewport: entry.getSidebarViewport(),
      isCurrent: () => sidebar.value === binding,
      sync: (placement) => (binding.isCurrent() ? entry.session.sync(placement) : Promise.resolve())
    }
    sidebar.value = binding
    entry.open()
    void binding.sync(null).catch((reason: unknown) => console.warn('[Browser sidebar]', reason))
    return true
  }

  function close(id: string) {
    if (focusedId.value === id) focusedId.value = undefined
    if (sidebar.value?.id === id) closeSidebar()
    const entry = entries.get(id)
    if (!entry) return
    entries.delete(id)
    for (const [nodeId, source] of textImports) {
      if (source.browserId === id) textImports.delete(nodeId)
    }
    entry.dispose()
  }

  function reset() {
    presentedIds.value = []
    for (const id of entries.keys()) close(id)
    textImports.clear()
    generation.value++
  }

  function setEntry(id: string, entry: ReturnType<typeof createEntry>) {
    entries.set(id, entry)
    if (hidingForTabClose) {
      void entry.session
        .hideForTabClose()
        .catch((reason: unknown) => console.warn('[Canvas browser]', reason))
    }
    return entry
  }

  function canEditAddress(id: string) {
    const node = editor.graph.getNode(id)
    const url = readPluginData(node?.pluginData, OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl)
    return (
      !!node &&
      !!url &&
      canPlaceCanvasBrowser(url) &&
      !editor.state.readOnly &&
      !isDocumentRelativeBrowserAddress(url) &&
      !entries.get(id)?.session.worktree &&
      getNodeEditCapability(editor.graph, id).editable
    )
  }

  function setAddress(id: string, input: string, searchEngine: PreviewSearchEngine) {
    const node = editor.graph.getNode(id)
    if (!node || !canEditAddress(id)) return
    const address = previewInputURL(input, searchEngine)
    if (readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl) === address)
      return
    editor.updateNodeWithUndo(
      id,
      {
        pluginData: withPluginData(
          node.pluginData,
          OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl,
          address
        )
      },
      'Set browser start URL'
    )
  }

  const subscriptions = supportsCanvasBrowsers
    ? [
        editor.onEditorEvent('node:deleted', close),
        editor.onEditorEvent('node:updated', (id, changes) => {
          const entry = entries.get(id)
          if (entry && changes.pluginData) {
            const url = readPluginData(changes.pluginData, OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl)
            if (entry.url === url) return
            const keepOpen =
              entry.isOpen() &&
              !entry.session.worktree &&
              !isDocumentRelativeBrowserAddress(entry.url)
            close(id)
            if (
              keepOpen &&
              url &&
              !isDocumentRelativeBrowserAddress(url) &&
              canPlaceCanvasBrowser(url)
            ) {
              entries.set(id, createEntry(url, getDocumentSource, createCanvasBrowserSession(url)))
            }
          }
        }),
        editor.onEditorEvent('graph:replaced', reset)
      ]
    : []

  return {
    generation,
    presentedIds,
    focusedId,
    sidebar,
    canEditAddress,
    setAddress,
    openSidebar,
    closeSidebar,
    hasLiveTextTarget: (id: string) => entries.get(id)?.canShareText() ?? false,
    shareTextReader(id: string) {
      const entry = entries.get(id)
      if (!entry?.canShareText()) return undefined
      const revision = entry.pageRevision
      const current = () => entries.get(id) === entry && entry.pageRevision === revision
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
    },
    recordTextImport(
      browserId: string,
      session: CanvasBrowserSession,
      sourceURL: string,
      ids: string[]
    ) {
      if (!session.worktree || entries.get(browserId)?.session !== session) return
      const pending = [...ids]
      const visited = new Set<string>()
      for (const id of pending) {
        if (visited.has(id)) continue
        visited.add(id)
        const node = editor.graph.getNode(id)
        if (!node) continue
        if (node.type === 'TEXT' && node.text.trim())
          textImports.set(id, { browserId, session, sourceURL, before: node.text })
        pending.push(...node.childIds)
      }
    },
    textSource(id: string) {
      // Deletion can be undone with the same node ID. Keep its origin until the browser closes.
      const source = textImports.get(id)
      if (
        source &&
        entries.get(source.browserId)?.session === source.session &&
        editor.graph.getNode(id)?.type === 'TEXT'
      )
        return source
      return undefined
    },
    acceptTextChange(id: string, source: TextImport, after: string) {
      if (textImports.get(id) === source) textImports.set(id, { ...source, before: after })
    },
    registerDocumentSource(source: () => string | null) {
      if (documentSource) invalidateDocumentHTML()
      documentSource = source
      return () => {
        if (documentSource !== source) return
        documentSource = undefined
        invalidateDocumentHTML()
      }
    },
    invalidateDocumentHTML,
    registerPickerCancel(cancel: (source?: 'editor-escape') => boolean) {
      cancelPicker = cancel
      return () => {
        if (cancelPicker === cancel) cancelPicker = undefined
      }
    },
    cancelActivePicker(source?: 'editor-escape') {
      return cancelPicker?.(source) ?? false
    },
    registerSelectionFraming(frame: () => boolean) {
      frameBrowserSelection = frame
      return () => {
        if (frameBrowserSelection === frame) frameBrowserSelection = undefined
      }
    },
    frameSelection() {
      return frameBrowserSelection?.() ?? false
    },
    hideForTabClose() {
      if (!entries.size) return undefined
      hidingForTabClose = true
      return Promise.all(Array.from(entries.values(), ({ session }) => session.hideForTabClose()))
    },
    resumeAfterTabCloseCancelled() {
      if (!hidingForTabClose) return
      hidingForTabClose = false
      for (const { session } of entries.values()) {
        void session
          .resumeAfterTabCloseCancelled()
          .catch((reason: unknown) => console.warn('[Canvas browser]', reason))
      }
    },
    adopt(id: string, url: string, session: CanvasBrowserSession) {
      close(id)
      setEntry(id, createEntry(url, getDocumentSource, session))
    },
    acquire(id: string, url: string) {
      const existing = entries.get(id)
      if (existing?.url === url) return existing.acquire()
      close(id)
      return setEntry(id, createEntry(url, getDocumentSource)).acquire()
    },
    dispose() {
      cancelPicker = undefined
      frameBrowserSelection = undefined
      for (const stop of subscriptions) stop()
      reset()
    }
  }
}
