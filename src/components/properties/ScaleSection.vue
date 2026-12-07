<script setup lang="ts">
import { computed, ref, useId, useTemplateRef, watch } from 'vue'

import { getNodeEditCapability } from '@open-pencil/core'
import { createSceneGeometry } from '@open-pencil/core/geometry'
import { computeBounds } from '@open-pencil/scene-graph/geometry'
import { canRescaleNode } from '@open-pencil/scene-graph/scaling'
import { useI18n } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import PanelSection from '@/components/ui/panel/PanelSection.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

const store = useEditorStore()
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
const selection = useSceneComputed(() => {
  const nodes = store.getSelectedNodes()
  return nodes.length > 0 &&
    !store.state.readOnly &&
    nodes.every(
      (node) =>
        !node.locked && canRescaleNode(node) && getNodeEditCapability(store.graph, node.id).editable
    )
    ? nodes
    : null
})
const anchor = ref(4)
const factor = ref<string | number>('100%')
const invalid = ref(false)
const applyFailed = ref(false)
const factorId = useId()
const anchorId = useId()
const feedbackId = useId()
const factorField = useTemplateRef<InstanceType<typeof AppInput>>('factorField')
watch([() => store.state.selectedIds, () => store.state.currentPageId], () => {
  factor.value = '100%'
  invalid.value = false
  applyFailed.value = false
})
watch(factor, () => {
  invalid.value = false
  applyFailed.value = false
})

function apply() {
  const nodes = selection.value
  if (!nodes) return
  const input = /^((?:\d+(?:[.,]\d*)?|[.,]\d+))\s*(%)?$/.exec(String(factor.value).trim())
  const scale = input ? Number(input[1].replace(',', '.')) / (input[2] ? 100 : 1) : Number.NaN
  if (!Number.isFinite(scale) || scale < 0.01) {
    invalid.value = true
    factorField.value?.focus()
    return
  }
  if (scale === 1) {
    store.setTool('SELECT')
    return
  }
  const ids = nodes.map((node) => node.id)
  const selected = new Set(ids)
  const roots = nodes.filter(
    (node) => !node.parentId || !store.graph.closest(node.parentId, (p) => selected.has(p.id))
  )
  const geometry = createSceneGeometry(store.graph)
  const x = (anchor.value % 3) / 2
  const y = Math.floor(anchor.value / 3) / 2
  const [root] = roots
  if (!root) return
  const bounds = computeBounds(roots.map(geometry.bounds))
  const origin =
    roots.length === 1
      ? geometry.toWorld(root, { x: root.width * x, y: root.height * y })
      : { x: bounds.x + bounds.width * x, y: bounds.y + bounds.height * y }
  try {
    const edit = store.beginScaleNodes(ids, origin)
    edit.update(scale)
    edit.commit()
    store.setTool('SELECT')
  } catch (reason) {
    console.warn('[Scale selection]', reason)
    applyFailed.value = true
  }
}
</script>

<template>
  <PanelSection v-if="selection" :label="tools.scale">
    <form class="grid min-w-0 gap-2" @submit.prevent.stop="apply">
      <PanelFieldGroup :label="panels.scaleAnchor" :for="anchorId">
        <AppSelect
          :id="anchorId"
          v-model="anchor"
          :label="panels.scaleAnchor"
          :options="options"
          :ui="{ trigger: 'w-full' }"
        />
      </PanelFieldGroup>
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
      <AppAlert
        v-if="invalid || applyFailed"
        :id="feedbackId"
        :heading="invalid ? panels.scaleInvalidFactor : panels.scaleApplyFailed"
        tone="error"
      />
    </form>
  </PanelSection>
</template>
