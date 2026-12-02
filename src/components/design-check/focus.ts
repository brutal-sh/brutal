import type { EventBusKey } from '@vueuse/core'

export const designCheckFocusRequested: EventBusKey<void> = Symbol('design-check-focus')
