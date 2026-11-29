<script setup lang="ts">
import { computed } from 'vue'

import type { ThinkingLevel } from '@/app/ai/models/types'

import { chatThinkingTheme } from './ui'

const { level } = defineProps<{ level: ThinkingLevel }>()
const ui = chatThinkingTheme()

const FILLED: Record<Exclude<ThinkingLevel, 'default' | 'off'>, number> = {
  minimal: 1,
  low: 2,
  medium: 3,
  high: 4,
  xhigh: 5
}
const BAR_HEIGHTS = ['40%', '55%', '70%', '85%', '100%']
const filled = computed(() => (level === 'default' || level === 'off' ? 0 : FILLED[level]))
</script>

<template>
  <span :class="ui.meter()" :data-level="level" aria-hidden="true" data-slot="thinking-meter">
    <icon-lucide-sliders-horizontal v-if="level === 'default'" :class="ui.symbol()" />
    <icon-lucide-minus v-else-if="level === 'off'" :class="ui.symbol()" />
    <template v-else>
      <span
        v-for="(height, index) in BAR_HEIGHTS"
        :key="height"
        :class="ui.bar()"
        :data-filled="index < filled"
        :style="{ height }"
      />
    </template>
  </span>
</template>
