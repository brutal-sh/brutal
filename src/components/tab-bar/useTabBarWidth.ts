import { useResizeObserver } from '@vueuse/core'
import { nextTick, onScopeDispose, ref, watch, type WatchSource } from 'vue'

const minimumWidthChange = 0.5
const tabWidthMotion = { duration: 300, easing: 'ease-out' } satisfies KeyframeAnimationOptions

/** Animate only document-count changes, leaving responsive resizing to the tab bar's CSS. */
export function useTabBarWidth(
  scroller: () => HTMLElement | null,
  count: WatchSource<number>,
  enabled: () => boolean
) {
  const animating = ref(false)
  const bar = () => scroller()?.closest<HTMLElement>('[data-slot="tab-bar"]') ?? null
  let animation: Animation | undefined
  let containerWidth: number | undefined

  function cancel() {
    animation?.cancel()
    animation = undefined
    animating.value = false
  }

  useResizeObserver(
    () => bar()?.parentElement,
    ([entry]) => {
      if (animation && entry.target.getBoundingClientRect().width !== containerWidth) cancel()
    }
  )
  watch(
    enabled,
    (allowed) => {
      if (!allowed) cancel()
    },
    { flush: 'sync' }
  )
  onScopeDispose(cancel)

  watch(count, async (_, __, onCleanup) => {
    const element = bar()
    const container = element?.parentElement
    const row = scroller()
    if (!element || !container || !row || !enabled()) return
    if (!animation && row.scrollWidth > row.clientWidth + 1) return

    const start = element.getBoundingClientRect().width
    const available = container.getBoundingClientRect().width
    const pending = new AbortController()
    onCleanup(() => pending.abort())
    cancel()
    await nextTick()
    if (
      pending.signal.aborted ||
      !enabled() ||
      bar() !== element ||
      row.scrollWidth > row.clientWidth + 1 ||
      container.getBoundingClientRect().width !== available
    )
      return

    const end = element.getBoundingClientRect().width
    if (Math.abs(end - start) < minimumWidthChange) return

    containerWidth = available
    const motion = element.animate([{ width: `${start}px` }, { width: `${end}px` }], tabWidthMotion)
    animation = motion
    animating.value = true
    motion.onfinish = () => {
      if (animation !== motion) return
      animation = undefined
      animating.value = false
    }
  })
  return animating
}
