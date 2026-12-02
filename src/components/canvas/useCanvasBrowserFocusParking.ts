import { useTimeoutFn } from '@vueuse/core'
import { computed, ref, watch, type ShallowRef } from 'vue'

const BACKGROUND_BROWSER_DELAY_MS = 5000

/** Only a browser that yielded native focus to a sibling is eligible for idle parking. */
export function useCanvasBrowserFocusParking(
  id: string,
  focusedId: ShallowRef<string | undefined>,
  canPark: () => boolean
) {
  const state = ref<'ready' | 'waiting' | 'parked'>('ready')
  const parked = computed(() => state.value === 'parked')
  const eligible = computed(() => state.value === 'waiting' && canPark())
  const delay = useTimeoutFn(
    () => {
      if (eligible.value) state.value = 'parked'
    },
    BACKGROUND_BROWSER_DELAY_MS,
    { immediate: false }
  )

  function reset() {
    state.value = 'ready'
  }

  watch(
    focusedId,
    (current, previous) => {
      if (current === id) reset()
      else if (current && previous === id) state.value = 'waiting'
    },
    { flush: 'sync' }
  )
  watch(eligible, (allowed) => {
    if (allowed) delay.start()
    else delay.stop()
  })

  return { parked, reset }
}
