import { useEventListener, useRafFn } from '@vueuse/core'
import { onScopeDispose, ref, shallowRef, type ShallowRef } from 'vue'

type Position = 'before' | 'after'
type DropTarget = { tabId: string; position: Position }
type Drag = {
  sourceId: string
  trigger: HTMLElement
  pointerId: number
  startX: number
  scrollBounds: DOMRect
  scrollDirection: number
  x: number
  y: number
}

const THRESHOLD = 5
const SCROLL_EDGE = 24
const SCROLL_SPEED = 0.6

export function useTabReorder(
  scroller: Readonly<ShallowRef<HTMLElement | null>>,
  move: (sourceId: string, targetId: string, position: Position) => void
) {
  const draggingId = ref<string | null>(null)
  const dropTarget = shallowRef<DropTarget | null>(null)
  let drag: Drag | null = null

  function updateTarget({ x, y, sourceId }: Drag) {
    const row = scroller.value
    const target = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-document-tab-id]')
    const tabId = target?.dataset.documentTabId
    if (!target || !tabId || tabId === sourceId || !row?.contains(target)) {
      dropTarget.value = null
      return
    }
    const bounds = target.getBoundingClientRect()
    const position = x < bounds.left + bounds.width / 2 ? 'before' : 'after'
    if (dropTarget.value?.tabId !== tabId || dropTarget.value.position !== position)
      dropTarget.value = { tabId, position }
  }

  const scroll = useRafFn(
    ({ delta }) => {
      const row = scroller.value
      if (!row || !drag?.scrollDirection) return
      const previous = row.scrollLeft
      const step = Math.min(delta, 32) * SCROLL_SPEED * drag.scrollDirection
      const end = row.scrollWidth - row.clientWidth
      const left = Math.max(0, Math.min(end, previous + step))
      if (left === previous) return
      row.scrollTo({ left, behavior: 'instant' })
      if (row.scrollLeft !== previous) updateTarget(drag)
    },
    { immediate: false }
  )

  function start(event: PointerEvent, sourceId: string) {
    const trigger = event.currentTarget
    if (
      drag ||
      !event.isPrimary ||
      event.button !== 0 ||
      event.pointerType !== 'mouse' ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !(trigger instanceof HTMLElement)
    )
      return
    const scrollBounds = scroller.value?.getBoundingClientRect()
    if (!scrollBounds) return
    const { pointerId, clientX, clientY } = event
    trigger.setPointerCapture(pointerId)
    drag = {
      sourceId,
      trigger,
      pointerId,
      startX: clientX,
      x: clientX,
      y: clientY,
      scrollBounds,
      scrollDirection: 0
    }
  }

  function track(event: PointerEvent) {
    if (!drag || drag.pointerId !== event.pointerId) return
    if (!draggingId.value && Math.abs(event.clientX - drag.startX) < THRESHOLD) return
    if (!draggingId.value) {
      draggingId.value = drag.sourceId
      scroll.resume()
    }
    drag.x = event.clientX
    drag.y = event.clientY
    drag.scrollDirection = edgeDirection(drag)
    updateTarget(drag)
  }

  function edgeDirection({ x, y, scrollBounds: { left, right, top, bottom } }: Drag) {
    if (x < left || x >= right || y < top || y >= bottom) return 0
    if (x - left < SCROLL_EDGE) return -1
    return right - x < SCROLL_EDGE ? 1 : 0
  }

  function cancel() {
    if (!drag) return
    const { trigger, pointerId } = drag
    drag = null
    draggingId.value = null
    dropTarget.value = null
    scroll.pause()
    if (trigger.hasPointerCapture(pointerId)) trigger.releasePointerCapture(pointerId)
  }

  function cancelPointer(event: PointerEvent) {
    if (event.pointerId === drag?.pointerId) cancel()
  }

  function finish(event: PointerEvent) {
    if (event.pointerId !== drag?.pointerId) return
    track(event)
    const sourceId = drag.sourceId
    const target = dropTarget.value
    cancel()
    if (target) move(sourceId, target.tabId, target.position)
  }

  useEventListener(window, ['blur', 'resize'], cancel)
  useEventListener(
    window,
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || !draggingId.value) return
      event.preventDefault()
      event.stopPropagation()
      cancel()
    },
    { capture: true }
  )
  onScopeDispose(cancel)

  return { draggingId, dropTarget, start, track, finish, cancelPointer }
}
