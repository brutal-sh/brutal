import { useEventListener, useIntervalFn } from '@vueuse/core'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'

import type { createCanvasBrowserSession } from '@/app/browser-preview/canvas/layers'
import { browserImportTarget } from '@/app/browser-preview/dom/placement'
import { browserElementAttachment } from '@/app/browser-preview/picker/chat'
import { useActiveEditorStoreRef, type EditorStore } from '@/app/editor/active-store'
import { toast } from '@/app/shell/ui'

type Session = ReturnType<typeof createCanvasBrowserSession>
type Drag = {
  id: string
  session: Session
  token: string
  bounds: () => DOMRect | undefined
  url?: string
  importing?: boolean
}

export function useCanvasBrowserDrag(
  canvas: HTMLCanvasElement,
  store: EditorStore,
  browserIds: () => ReadonlySet<string>
) {
  const active = shallowRef<Drag | null>(null)
  const activeStore = useActiveEditorStoreRef()
  const chatDropSelector = '[data-browser-element-drop]'
  let reading = false

  function stop(id?: string) {
    const drag = active.value
    if (!drag || (id && drag.id !== id)) return false
    active.value = null
    void drag.session.drag(drag.token, 'stop').catch(() => undefined)
    return true
  }

  function chatDropTarget(target: EventTarget | null) {
    return target instanceof Element && activeStore.value === store && !store.state.readOnly
      ? target.closest<HTMLElement>(chatDropSelector)
      : null
  }

  function cancelled(id: string, token: string) {
    if (active.value?.id === id && active.value.token === token) active.value = null
  }

  function report(error: unknown) {
    toast.error(error instanceof Error ? error.message : String(error))
  }

  async function toggle(id: string, session: Session, bounds: Drag['bounds']) {
    const same = active.value?.id === id
    stop()
    if (same || store.state.readOnly) return
    const drag: Drag = { id, session, bounds, token: crypto.randomUUID() }
    active.value = drag
    try {
      const state = await session.drag(drag.token, 'start')
      if (active.value === drag) active.value = { ...drag, url: state.url }
    } catch (error) {
      if (active.value !== drag) return
      stop(id)
      report(error)
    }
  }

  async function readDrag() {
    const drag = active.value
    if (!drag?.url || drag.importing || reading) return
    reading = true
    try {
      const state = await drag.session.drag(drag.token, 'read')
      if (active.value !== drag) return
      if (!state.picking || state.url !== drag.url) {
        stop(drag.id)
        return
      }
      // A native child can receive the actual mouse release outside its viewport.
      const bounds = drag.bounds()
      const { drop } = state
      if (!bounds || !drop) return
      const x = bounds.left + (drop.x * bounds.width) / drop.viewportWidth
      const y = bounds.top + (drop.y * bounds.height) / drop.viewportHeight
      const target = document.elementFromPoint(x, y)
      if (target === canvas) void place(drag, drag.url, x, y)
      else {
        const composer = chatDropTarget(target)
        if (composer) void attach(drag, drag.url, composer)
      }
    } catch {
      if (active.value === drag) stop(drag.id)
    } finally {
      reading = false
    }
  }

  const { pause, resume } = useIntervalFn(() => void readDrag(), 400, { immediate: false })
  watch(
    () => !!active.value,
    (armed) => (armed ? resume() : pause())
  )

  watch(
    () => store.state.readOnly,
    (readOnly) => {
      if (readOnly) stop()
    },
    { flush: 'sync' }
  )

  useEventListener(canvas, 'dragover', (event) => {
    if (
      !active.value?.url ||
      active.value.importing ||
      !event.isTrusted ||
      !event.dataTransfer?.types.includes('text/plain') ||
      store.state.readOnly
    )
      return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  })

  useEventListener(canvas, 'drop', (event) => {
    const drag = active.value
    if (
      !drag?.url ||
      drag.importing ||
      !event.isTrusted ||
      event.dataTransfer?.getData('text/plain') !== `brutal-element:${drag.token}`
    )
      return
    event.preventDefault()
    void place(drag, drag.url, event.clientX, event.clientY)
  })

  useEventListener(document, 'dragover', (event) => {
    if (
      !active.value?.url ||
      active.value.importing ||
      !event.isTrusted ||
      !event.dataTransfer?.types.includes('text/plain') ||
      !chatDropTarget(event.target)
    )
      return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  })

  useEventListener(
    document,
    'drop',
    (event) => {
      const drag = active.value
      if (
        !drag?.url ||
        !event.isTrusted ||
        event.dataTransfer?.getData('text/plain') !== `brutal-element:${drag.token}`
      )
        return
      const composer = chatDropTarget(event.target)
      if (!composer) return
      // CodeMirror would otherwise insert the gesture token as plain draft text.
      event.preventDefault()
      event.stopPropagation()
      if (!drag.importing) void attach(drag, drag.url, composer)
    },
    { capture: true }
  )

  async function attach(drag: Drag, url: string, composer: HTMLElement) {
    const importing = { ...drag, importing: true }
    active.value = importing
    const isCurrent = () => active.value === importing
    try {
      const context = await drag.session.drag(drag.token, 'context')
      if (!isCurrent() || !composer.isConnected || chatDropTarget(composer) !== composer) return
      const attachment = context.url === url ? browserElementAttachment(context) : null
      if (!attachment) {
        toast.error('The element is no longer available. Select it again.')
        return
      }
      store.chatDraft.setBrowserElement(attachment.file, attachment.text)
      toast.info('Element added to chat.')
    } catch (error) {
      if (isCurrent()) report(error)
    } finally {
      if (isCurrent()) stop(drag.id)
    }
  }

  async function place(drag: Drag, url: string, clientX: number, clientY: number) {
    const rect = canvas.getBoundingClientRect()
    const point = store.screenToCanvas(clientX - rect.left, clientY - rect.top)
    for (const id of browserIds()) {
      const bounds = store.graph.getAbsoluteBounds(id)
      if (
        point.x >= bounds.x &&
        point.x < bounds.x + bounds.width &&
        point.y >= bounds.y &&
        point.y < bounds.y + bounds.height
      )
        return
    }
    const importing = { ...drag, importing: true }
    active.value = importing
    const isCurrent = () => active.value === importing
    try {
      const target = browserImportTarget(store, isCurrent, {
        point,
        onPlaced: (ids) => store.canvasBrowsers.recordTextImport(drag.id, drag.session, url, ids),
        parent: () => {
          const hit = store.graph.hitTestDropTarget(
            point.x,
            point.y,
            browserIds(),
            store.state.currentPageId
          )
          return hit ? store.acceptingParent(hit.id) : store.state.currentPageId
        }
      })
      const page = await drag.session.extractDrag(drag.token, url)
      await target.place(page, isCurrent)
    } catch (error) {
      if (isCurrent()) report(error)
    } finally {
      if (isCurrent()) stop(drag.id)
    }
  }

  onScopeDispose(
    store.canvasBrowsers.registerPickerCancel((source) => {
      const drag = active.value
      if (
        source === 'editor-escape' &&
        drag &&
        !drag.importing &&
        store.state.selectedIds.size > 0 &&
        !store.state.selectedIds.has(drag.id)
      )
        return false
      return stop()
    })
  )
  onScopeDispose(() => stop())
  return { activeId: computed(() => active.value?.id), toggle, stop, cancelled }
}
