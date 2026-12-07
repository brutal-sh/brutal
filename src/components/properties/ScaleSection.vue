<script setup lang="ts">
import { computed, ref, useId, useTemplateRef, watch } from 'vue'

import { createSceneGeometry } from '@open-pencil/core/geometry'
import type { SceneNode } from '@open-pencil/scene-graph'
import { computeBounds } from '@open-pencil/scene-graph/geometry'
import { useI18n } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import NumberField from '@/components/inputs/NumberField.vue'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import PanelGrid from '@/components/ui/panel/PanelGrid.vue'
import PanelSection from '@/components/ui/panel/PanelSection.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

const store = useEditorStore()
const { nodes } = defineProps<{ nodes: readonly SceneNode[] }>()
const { common, panels, tools } = useI18n()
const options = computed(() => [
  { value: 0, label: panels.value.scaleTopLeft },
  { value: 1, label: panels.value.scaleTopCenter },
  { value: 2, label: panels.value.scaleTopRight },
  { value: 3, label: panels.value.scaleMiddleLeft },
  { value: 4, label: panels.value.scaleCenter },
  { value: 5, label: panels.value.scaleMiddleRight },
  { value: 6, label: panels.value.scaleBottomLeft },
  { value: 7, label: panels.value.scaleBottomCenter },
  { value: 8, label: panels.value.scaleBottomRight }
])
const selection = computed(() => {
  const ids = nodes.map((node) => node.id)
  const selected = new Set(ids)
  const roots = nodes.filter(
    (node) => !node.parentId || !store.graph.closest(node.parentId, (p) => selected.has(p.id))
  )
  const geometry = createSceneGeometry(store.graph)
  const [single] = roots.length === 1 ? roots : []
  const bounds = computeBounds(roots.map(geometry.bounds))
  return {
    ids,
    width: single?.width ?? bounds.width,
    height: single?.height ?? bounds.height,
    origin(x: number, y: number) {
      return single
        ? geometry.toWorld(single, { x: single.width * x, y: single.height * y })
        : { x: bounds.x + bounds.width * x, y: bounds.y + bounds.height * y }
    }
  }
})
type Axis = 'width' | 'height'
const axes: readonly Axis[] = ['width', 'height']
const anchor = ref(4)
const factor = ref<string | number>('100%')
const invalid = ref(false)
const invalidDimension = ref<Axis | null>(null)
const applyFailed = ref(false)
const factorId = useId()
const anchorId = useId()
const feedbackId = useId()
const factorField = useTemplateRef<InstanceType<typeof AppInput>>('factorField')
watch([() => store.state.selectedIds, () => store.state.currentPageId], () => {
  factor.value = '100%'
  clearFeedback()
})
function clearFeedback() {
  invalid.value = false
  invalidDimension.value = null
  applyFailed.value = false
}
watch(factor, clearFeedback)

function validScale(scale: number) {
  return Number.isFinite(scale) && scale >= 0.01
}

function applyScale(scale: number) {
  if (scale === 1) return true
  const target = selection.value
  const origin = target.origin((anchor.value % 3) / 2, Math.floor(anchor.value / 3) / 2)
  try {
    const edit = store.beginScaleNodes(target.ids, origin)
    edit.update(scale)
    edit.commit()
    return true
  } catch (reason) {
    console.warn('[Scale selection]', reason)
    applyFailed.value = true
    return false
  }
}

function applyFactor() {
  clearFeedback()
  const input = /^((?:\d+(?:[.,]\d*)?|[.,]\d+))\s*(%)?$/.exec(String(factor.value).trim())
  const scale = input ? Number(input[1].replace(',', '.')) / (input[2] ? 100 : 1) : Number.NaN
  if (!validScale(scale)) {
    invalid.value = true
    factorField.value?.focus()
    return
  }
  if (applyScale(scale)) store.setTool('SELECT')
}

function applyDimension(axis: Axis, value: number) {
  clearFeedback()
  const scale = value / selection.value[axis]
  if (!validScale(scale)) {
    invalidDimension.value = axis
    return
  }
  applyScale(scale)
}
</script>

<template>
  <PanelSection :label="tools.scale">
    <div class="grid min-w-0 gap-2">
      <PanelFieldGroup :label="panels.scaleAnchor" :for="anchorId">
        <AppSelect
          :id="anchorId"
          v-model="anchor"
          :label="panels.scaleAnchor"
          :options="options"
          :ui="{ trigger: 'w-full' }"
        />
      </PanelFieldGroup>
      <PanelGrid :key="JSON.stringify(selection.ids)" :columns="2">
        <NumberField
          v-for="axis in axes"
          :key="axis"
          :aria-label="panels[axis]"
          :aria-invalid="invalidDimension === axis || undefined"
          :aria-describedby="invalidDimension === axis ? feedbackId : undefined"
          :icon="axis === 'width' ? 'W' : 'H'"
          :model-value="selection[axis]"
          :precision="2"
          :inherit-binding="false"
          :disabled="selection[axis] <= 0"
          @commit="applyDimension(axis, $event)"
          @invalid="invalidDimension = axis"
          @editing-change="$event && clearFeedback()"
        />
      </PanelGrid>
      <form class="min-w-0" @submit.prevent.stop="applyFactor">
        <PanelFieldGroup :label="panels.scaleFactor" :for="factorId">
          <div class="flex w-full min-w-0 items-center gap-1.5">
            <AppInput
              :id="factorId"
              ref="factorField"
              v-model="factor"
              class="min-w-0 flex-1"
              tone="panel"
              :aria-describedby="invalid ? feedbackId : undefined"
              :aria-invalid="invalid"
              :state="invalid ? 'invalid' : 'idle'"
              @focus="factorField?.select()"
            />
            <AppButton type="submit" variant="outline">{{ common.apply }}</AppButton>
          </div>
        </PanelFieldGroup>
      </form>
      <AppAlert
        v-if="invalid || invalidDimension || applyFailed"
        :id="feedbackId"
        :heading="
          invalid
            ? panels.scaleInvalidFactor
            : invalidDimension
              ? panels.scaleInvalidDimension
              : panels.scaleApplyFailed
        "
        tone="error"
      />
    </div>
  </PanelSection>
</template>
