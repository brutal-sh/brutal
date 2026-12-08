<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed, useTemplateRef } from 'vue'

import IconButton from '@/components/ui/button/IconButton.vue'
import theme from '@/theme/browser-picker'

import { useBrowserPicker } from './use'

const { disabled = false } = defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{ focusPage: [] }>()
const picker = useBrowserPicker()
const active = computed(() => !!(picker.state.value?.picking || picker.state.value?.pick))
const ui = tv(theme)()
const button = useTemplateRef<InstanceType<typeof IconButton>>('button')
defineExpose({ focus: () => button.value?.focus({ preventScroll: true }) })

async function togglePicker(event: MouseEvent) {
  if (active.value) {
    await picker.stop()
    return
  }
  const button = event.currentTarget
  const started = await picker.start()
  const focused = document.activeElement
  if (
    event.detail === 0 &&
    started?.picking &&
    button instanceof HTMLButtonElement &&
    button.isConnected &&
    (focused === button || focused === document.body)
  ) {
    emit('focusPage')
  }
}
</script>

<template>
  <IconButton
    ref="button"
    :label="active ? 'Stop selecting an element' : 'Select an element'"
    :class="ui.button()"
    :active="active"
    :disabled="disabled || (!active && picker.pending.value)"
    @click="togglePicker"
  >
    <icon-lucide-square-mouse-pointer class="size-3.5" />
  </IconButton>
</template>
