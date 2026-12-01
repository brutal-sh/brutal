import { ref } from 'vue'

import type { Editor } from '@open-pencil/core'
import { OPEN_PENCIL_PLUGIN_DATA, readPluginData } from '@open-pencil/scene-graph/plugin-data'

import { createBrowserBackdrop } from './backdrop'
import {
  createCanvasBrowserSession,
  supportsCanvasBrowsers,
  type CanvasBrowserSession,
  type CanvasBrowserStatus
} from './canvas-layers'
import type { CanvasBrowserEscape } from './schema'

type EscapeHandler = (event: CanvasBrowserEscape) => void

function createEntry(url: string, prepared?: CanvasBrowserSession) {
  const session = prepared ?? createCanvasBrowserSession(url)
  const live = ref(!!prepared)
  const status = ref<CanvasBrowserStatus>('loading')
  const backdrop = createBrowserBackdrop(session.captureFrame)
  let owner: symbol | undefined
  let listening: ReturnType<typeof session.listen> | undefined
  let onEscape: EscapeHandler | undefined

  return {
    url,
    acquire() {
      const token = Symbol('canvas browser owner')
      owner = token
      onEscape = undefined
      return {
        session,
        live,
        status,
        backdrop,
        isCurrent: () => owner === token,
        listen(handleEscape: EscapeHandler) {
          if (owner !== token) return
          onEscape = handleEscape
          listening ??= session
            .listen(
              (next) => {
                status.value = next
              },
              (event) => onEscape?.(event)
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
          onEscape = undefined
          void session
            .sync(null)
            .catch((reason: unknown) => console.warn('[Canvas browser]', reason))
        }
      }
    },
    dispose() {
      owner = undefined
      onEscape = undefined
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
  let cancelPicker: (() => boolean) | undefined

  function close(id: string) {
    const entry = entries.get(id)
    if (!entry) return
    entries.delete(id)
    entry.dispose()
  }

  function reset() {
    for (const id of entries.keys()) close(id)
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
