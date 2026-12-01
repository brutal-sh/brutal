import { computed, ref, shallowReactive } from 'vue'

import type { Editor } from '@open-pencil/core'
import {
  isDocumentRelativeBrowserAddress,
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData
} from '@open-pencil/scene-graph/plugin-data'

import { createBrowserBackdrop } from '@/app/browser-preview/backdrop'
import type { CanvasBrowserEscape } from '@/app/browser-preview/schema'

import {
  createCanvasBrowserSession,
  supportsCanvasBrowsers,
  type CanvasBrowserSession,
  type CanvasBrowserStatus
} from './layers'

type EscapeHandler = (event: CanvasBrowserEscape) => void
type LinkHandler = (url: string) => void
type TextImport = {
  browserId: string
  session: CanvasBrowserSession
  sourceURL: string
  before: string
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
  let handlers: { escape: EscapeHandler; openLink: LinkHandler } | undefined
  let permission: Promise<boolean> | undefined
  let permissionRevision = 0
  const live = local
    ? computed({
        get: () => enabled.value,
        set(opened: boolean) {
          if (opened === enabled.value) return
          permissionRevision++
          enabled.value = opened
          if (opened) {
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
          if (!placement) return native.sync(null)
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
          if (!permission) {
            if (!document) throw new Error('Open a saved local document before previewing HTML.')
            permission = native.authorizeDocumentHTML(document, current)
          }
          const permitted = await permission
          if (!current()) return
          if (permitted) await native.sync(placement)
          else live.value = false
        }
      }
    : native

  return {
    url,
    session,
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
        backdrop,
        isCurrent: () => owner === token,
        takeInitialWorktreeReveal() {
          if (owner !== token || !initialWorktreeReveal) return false
          initialWorktreeReveal = false
          return true
        },
        listen(escape: EscapeHandler, openLink: LinkHandler) {
          if (owner !== token) return undefined
          handlers = { escape, openLink }
          listening ??= session
            .listen(
              (next) => {
                status.value = next
              },
              (event) => handlers?.escape(event),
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
  const presentedIds = ref<readonly string[]>([])
  const textImports = shallowReactive(new Map<string, TextImport>())
  let cancelPicker: (() => boolean) | undefined
  let documentSource: (() => string | null) | undefined

  function invalidateDocumentHTML() {
    for (const entry of entries.values()) entry.invalidateDocumentHTML()
  }

  const getDocumentSource = () => documentSource?.() ?? null

  function close(id: string) {
    textImports.delete(id)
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

  const subscriptions = supportsCanvasBrowsers
    ? [
        editor.onEditorEvent('node:deleted', close),
        editor.onEditorEvent('node:updated', (id, changes) => {
          const entry = entries.get(id)
          if (entry && changes.pluginData) {
            const url = readPluginData(changes.pluginData, OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl)
            if (entry.url !== url) close(id)
          }
        }),
        editor.onEditorEvent('graph:replaced', reset)
      ]
    : []

  return {
    generation,
    presentedIds,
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
      return textImports.get(id)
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
    registerPickerCancel(cancel: () => boolean) {
      cancelPicker = cancel
      return () => {
        if (cancelPicker === cancel) cancelPicker = undefined
      }
    },
    cancelActivePicker() {
      return cancelPicker?.() ?? false
    },
    adopt(id: string, url: string, session: CanvasBrowserSession) {
      close(id)
      entries.set(id, createEntry(url, getDocumentSource, session))
    },
    acquire(id: string, url: string) {
      const existing = entries.get(id)
      if (existing?.url === url) return existing.acquire()
      close(id)
      const entry = createEntry(url, getDocumentSource)
      entries.set(id, entry)
      return entry.acquire()
    },
    dispose() {
      cancelPicker = undefined
      for (const stop of subscriptions) stop()
      reset()
    }
  }
}
