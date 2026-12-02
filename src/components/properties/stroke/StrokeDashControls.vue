<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'

import type { Stroke } from '@open-pencil/scene-graph'
import { useStrokeControls } from '@open-pencil/vue/controls/stroke'
import { useI18n } from '@open-pencil/vue/i18n'

import NumberField from '@/components/inputs/NumberField.vue'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import AppSwitch from '@/components/ui/toggle/AppSwitch.vue'

const { stroke } = defineProps<{ stroke: Stroke }>()
const emit = defineEmits<{ patch: [changes: Partial<Stroke>] }>()
const controls = useStrokeControls()
const { common, panels } = useI18n()
const patternId = useId()
const hintId = useId()
const draft = ref<string | null>(null)
const saved = computed(() => stroke.dashPattern?.join(' ') ?? '')
const pattern = computed(() => {
  if (draft.value === null) return null
  const entries = draft.value.trim().split(/\s*,\s*|\s+/)
  if (entries.some((entry) => !/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(entry))) {
    return null
  }
  const lengths = entries.map(Number)
  return lengths.every(Number.isFinite) && lengths.some((length) => length > 0) ? lengths : null
})

watch(
  () => stroke,
  () => {
    draft.value = null
  }
)

function applyPattern() {
  const lengths = pattern.value
  if (!lengths) return
  draft.value = null
  if (lengths.join(' ') !== saved.value) emit('patch', { dashPattern: lengths })
}
</script>

<template>
  <div class="flex flex-col gap-3 border-b border-border pb-3">
    <div class="flex items-center justify-between gap-2 text-xs text-surface">
      <span>{{ panels.strokeDash }}</span>
      <AppSwitch
        :label="panels.strokeDash"
        :model-value="controls.dashState(stroke).on"
        data-property="stroke-dash"
        @update:model-value="emit('patch', controls.toggleDash(stroke))"
      />
    </div>
    <div v-if="controls.dashState(stroke).on" class="grid grid-cols-2 gap-2">
      <PanelFieldGroup :label="panels.strokeDashLength">
        <NumberField
          :model-value="stroke.dashPattern?.[0] ?? 6"
          :min="1"
          :aria-label="panels.strokeDashLength"
          data-property="stroke-dash-length"
          @update:model-value="emit('patch', controls.setDash(stroke, $event))"
        />
      </PanelFieldGroup>
      <PanelFieldGroup :label="panels.strokeDashGap">
        <NumberField
          :model-value="stroke.dashPattern?.[1] ?? stroke.dashPattern?.[0] ?? 6"
          :min="1"
          :aria-label="panels.strokeDashGap"
          data-property="stroke-dash-gap"
          @update:model-value="emit('patch', controls.setGap(stroke, $event))"
        />
      </PanelFieldGroup>
      <PanelFieldGroup class="col-span-2" :label="panels.strokeDashPattern" :for="patternId">
        <div class="flex w-full min-w-0 items-center gap-1.5">
          <AppInput
            :id="patternId"
            class="min-w-0 flex-1"
            tone="panel"
            :model-value="draft ?? saved"
            :aria-describedby="hintId"
            :aria-invalid="draft !== null && pattern === null"
            :state="draft !== null && pattern === null ? 'invalid' : 'idle'"
            @update:model-value="draft = String($event)"
            @enter.stop="applyPattern"
          />
          <AppButton variant="outline" :disabled="pattern === null" @click="applyPattern">
            {{ common.apply }}
          </AppButton>
        </div>
      </PanelFieldGroup>
      <p :id="hintId" class="col-span-2 text-xs text-muted">
        {{ panels.strokeDashPatternHint }}
      </p>
    </div>
  </div>
</template>
