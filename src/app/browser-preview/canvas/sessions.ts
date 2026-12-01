import { ref, shallowReactive } from 'vue'

import type { Editor } from '@open-pencil/core'
import { OPEN_PENCIL_PLUGIN_DATA, readPluginData } from '@open-pencil/scene-graph/plugin-data'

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

function createEntry(url: string, prepared?: CanvasBrowserSession) {
  const session = prepared ?? createCanvasBrowserSession(url)
  const live = ref(!!prepared)
  const status = ref<CanvasBrowserStatus>('loading')
  const backdrop = createBrowserBackdrop(session.captureFrame)
  let initialWorktreeReveal = !!prepared?.worktree
  let owner: symbol | undefined
  let listening: ReturnType<typeof session.listen> | undefined
  let handlers: { escape: EscapeHandler; openLink: LinkHandler } | undefined

  return {
    url,
    session,
    acquire() {
      const token = Symbol('canvas browser owner')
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
  const textImports = shallowReactive(new Map<string, TextImport>())
  let cancelPicker: (() => boolean) | undefined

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
      entries.set(id, createEntry(url, session))
    },
    acquire(id: string, url: string) {
      const existing = entries.get(id)
      if (existing?.url === url) return existing.acquire()
      close(id)
      const entry = createEntry(url)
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
