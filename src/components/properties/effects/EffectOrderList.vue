<script setup lang="ts">
import { computed, nextTick, useId } from 'vue'

import type { Effect } from '@open-pencil/scene-graph'
import { useI18n } from '@open-pencil/vue/i18n'
import { useFlatReorderDrag } from '@open-pencil/vue/shared/drag'

import IconButton from '@/components/ui/button/IconButton.vue'

const {
  effects,
  reverse,
  options,
  disabled = false
} = defineProps<{
  effects: Effect[]
  reverse: boolean
  options: readonly { value: Effect['type']; label: string }[]
  disabled?: boolean
}>()
const emit = defineEmits<{ reorder: [fromIndex: number, toIndex: number] }>()
const { panels } = useI18n()
const scope = useId()
const handles = new Map<number, HTMLElement>()

const rows = computed(() => {
  const rows = effects.map((effect, index) => ({
    effect,
    index,
    id: `${scope}:${index}`,
    label: options.find((option) => option.value === effect.type)?.label ?? effect.type
  }))
  return reverse ? rows.reverse() : rows
})

const drag = useFlatReorderDrag({
  items: () => rows.value,
  operations: (source) =>
    !disabled && source.startsWith(`${scope}:`)
      ? { 'reorder-before': true, 'reorder-after': true }
      : {},
  onMove: (source, target) => {
    const from = rows.value.find((row) => row.id === source)
    const to = rows.value[target]
    if (!disabled && from && to) emit('reorder', from.index, to.index)
  }
})

function setupRow(element: unknown, id: string, index: number) {
  const row = element instanceof HTMLElement ? element : null
  const handle = row?.querySelector<HTMLElement>('[data-effect-grip]')
  if (handle) handles.set(index, handle)
  else handles.delete(index)
  drag.setupItem(handle ? row : null, () => ({ id }), handle ?? undefined)
}

async function moveWithKey(event: KeyboardEvent, index: number) {
  if (disabled) return
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
  event.preventDefault()
  event.stopPropagation()
  const step = event.key === 'ArrowUp' ? -1 : 1
  const target = index + (reverse ? -step : step)
  if (target < 0 || target >= effects.length) return
  emit('reorder', index, target)
  await nextTick()
  handles.get(target)?.focus()
}
</script>

<template>
  <div
    v-for="{ effect, index, id, label } in rows"
    :key="id"
    :ref="(element) => setupRow(element, id, index)"
    class="relative flex min-w-0 items-start gap-0.5 data-[dragging]:opacity-40"
    :data-dragging="drag.draggingId.value === id || undefined"
  >
    <div
      v-if="drag.instructionTargetId.value === id"
      class="pointer-events-none absolute inset-x-0 z-10 h-0.5 rounded-full bg-accent"
      :class="drag.instruction.value?.operation === 'reorder-before' ? '-top-0.5' : '-bottom-0.5'"
    />
    <IconButton
      v-if="rows.length > 1"
      :label="panels.reorderEffect({ effect: label })"
      :disabled="disabled"
      data-effect-grip
      aria-keyshortcuts="ArrowUp ArrowDown"
      class="mt-0.5 shrink-0 cursor-grab active:cursor-grabbing"
      @keydown="moveWithKey($event, index)"
    >
      <icon-lucide-grip-vertical class="size-3.5" />
    </IconButton>
    <div class="min-w-0 flex-1">
      <slot :effect="effect" :index="index" />
    </div>
  </div>
</template>
