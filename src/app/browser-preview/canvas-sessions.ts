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

function createEntry(url: string, prepared?: CanvasBrowserSession) {
  const session = prepared ?? createCanvasBrowserSession(url)
  const live = ref(!!prepared)
  const status = ref<CanvasBrowserStatus>('loading')
  const backdrop = createBrowserBackdrop(session.captureFrame)
  let owner: symbol | undefined
  let listening: ReturnType<typeof session.onStatus> | undefined

  return {
    url,
    acquire() {
      const token = Symbol('canvas browser owner')
      owner = token
      return {
        session,
        live,
        status,
        backdrop,
        isCurrent: () => owner === token,
        listen() {
          listening ??= session
            .onStatus((next) => {
              status.value = next
            })
            .catch((reason: unknown) => {
              listening = undefined
              throw reason
            })
          return listening
        },
        release() {
          if (owner !== token) return
          owner = undefined
          void session
            .sync(null)
            .catch((reason: unknown) => console.warn('[Canvas browser]', reason))
        }
      }
    },
    dispose() {
      owner = undefined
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
      for (const stop of subscriptions) stop()
      reset()
    }
  }
}
