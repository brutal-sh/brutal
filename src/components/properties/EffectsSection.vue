<script setup lang="ts">
import { computed, ref } from 'vue'

import type { Effect, Fill, SceneNode } from '@open-pencil/scene-graph'
import { useI18n } from '@open-pencil/vue/i18n'

import ColorInput from '@/components/ColorPicker/ColorInput.vue'
import {
  commitDiscretePropertyListChange,
  useBlendModeGroups
} from '@/components/inputs/blend-mode'
import NumberField from '@/components/inputs/NumberField.vue'
import CompactEffectRow from '@/components/properties/effects/CompactEffectRow.vue'
import EffectOrderList from '@/components/properties/effects/EffectOrderList.vue'
import EffectShaderControls from '@/components/properties/effects/EffectShaderControls.vue'
import { availableEffectOptions } from '@/components/properties/effects/options'
import { useDocumentEffectsControls } from '@/components/properties/effects/useDocumentEffectsControls'
import PropertyItemRow from '@/components/properties/item-list/PropertyItemRow.vue'
import PropertyListRoot from '@/components/properties/PropertyListRoot.vue'
import { useSharedStylePicker } from '@/components/properties/shared-style/useSharedStylePicker'
import IconButton from '@/components/ui/button/IconButton.vue'
import Tip from '@/components/ui/overlay/Tip.vue'
import FillSwatch from '@/components/ui/paint/FillSwatch.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import PanelSection from '@/components/ui/panel/PanelSection.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

const effectsCtx = useDocumentEffectsControls()
const { compact = false } = defineProps<{ compact?: boolean }>()
const { panels } = useI18n()
const compactOptions = computed(() =>
  effectsCtx.effectOptions.filter((option) => option.value !== 'FOREGROUND_BLUR')
)
function optionsFor(nodes: SceneNode[]) {
  return availableEffectOptions(compactOptions.value, nodes)
}

const addedEffect = ref<number | null>(null)
function addCompactEffect(
  type: string,
  nodes: SceneNode[],
  sharedCount: number,
  add: (effect: Effect) => void
) {
  const option = optionsFor(nodes).find((option) => option.value === type && !option.disabled)
  if (!option) return
  add(effectsCtx.createDefaultEffect(option.value))
  addedEffect.value = sharedCount
}
function openAddedEffect(event: Event, disabled: boolean) {
  const index = addedEffect.value
  addedEffect.value = null
  if (disabled || index === null) return
  event.preventDefault()
  effectsCtx.expandedIndex.value = index
}
const blendModeGroups = useBlendModeGroups()
const {
  visible: stylesVisible,
  hasStyle,
  value: styleValue,
  options: styleOptions,
  update: updateStyle
} = useSharedStylePicker('effect')

function effectPreview(effect: Effect): Fill {
  return {
    type: 'SOLID',
    color: effect.color,
    opacity: 1,
    visible: effect.visible
  }
}
</script>

<template>
  <PropertyListRoot
    v-slot="{
      items,
      isMixed,
      disabled,
      activeNode,
      selectedNodes,
      selectedNodeIds,
      effectPositions,
      flush,
      actions
    }"
    prop-key="effects"
    :label="panels.effects"
    shared-effects
  >
    <PanelSection :label="panels.effects" :empty="!isMixed && items.length === 0">
      <template #actions>
        <AppSelect
          v-if="stylesVisible && !hasStyle && !disabled"
          :model-value="styleValue"
          :options="styleOptions"
          @update:model-value="updateStyle"
        >
          <template #trigger
            ><IconButton :label="panels.effectStyle" data-property="effect-style"
              ><icon-lucide-layout-grid class="size-3.5" /></IconButton
          ></template>
        </AppSelect>
        <AppSelect
          v-if="compact"
          :model-value="''"
          :label="panels.addEffect"
          :disabled="disabled"
          data-property="effect-add"
          :options="optionsFor(selectedNodes)"
          @update:model-value="
            !disabled && addCompactEffect($event, selectedNodes, items.length, actions.add)
          "
          @close-auto-focus="openAddedEffect($event, disabled)"
        >
          <template #trigger
            ><IconButton :label="panels.addEffect"><icon-lucide-plus class="size-3.5" /></IconButton
          ></template>
        </AppSelect>
        <IconButton
          v-else
          :label="panels.addEffect"
          :disabled="disabled"
          @click="actions.add(effectsCtx.createDefaultEffect())"
        >
          <icon-lucide-plus class="size-3.5" />
        </IconButton>
      </template>

      <AppSelect
        v-if="stylesVisible && hasStyle"
        :model-value="styleValue"
        :options="styleOptions"
        :label="panels.effectStyle"
        :disabled="disabled"
        data-property="effect-style"
        class="mb-1.5"
        @update:model-value="!disabled && updateStyle($event)"
      />

      <p v-if="isMixed" class="text-[11px] text-muted">{{ panels.mixedEffectsHelp }}</p>

      <EffectOrderList
        :key="JSON.stringify(selectedNodeIds)"
        v-slot="{ effect, index }"
        :effects="items"
        :options="effectsCtx.effectOptions"
        :reverse="compact"
        :disabled="disabled"
        @reorder="
          (from, to) => {
            effectsCtx.expandedIndex.value = null
            actions.reorder(from, to)
          }
        "
      >
        <CompactEffectRow
          v-if="compact"
          :effect="effect"
          :index="index"
          :active-node="activeNode"
          :selected-nodes="selectedNodes"
          :positions="effectPositions(index)"
          :disabled="disabled"
          :open="!disabled && effectsCtx.expandedIndex.value === index"
          :patch="actions.patch"
          :flush="flush"
          @update:open="effectsCtx.expandedIndex.value = $event ? index : null"
          @remove="effectsCtx.adjustExpandedAfterRemove(index)"
        />
        <div
          v-else
          :key="`${index}:${effect.visible ? 'visible' : 'hidden'}`"
          :data-effect-index="index"
          data-effect-group
        >
          <PropertyItemRow
            prop-key="effects"
            :index="index"
            :visibility-label="panels.toggleVisibility"
            :remove-label="panels.removeEffect"
            class="items-start"
            @remove="effectsCtx.adjustExpandedAfterRemove(index)"
          >
            <div class="flex min-w-0 flex-1 flex-col">
              <div class="flex min-w-0 items-center gap-1.5">
                <Tip
                  :label="
                    effectsCtx.expandedIndex.value === index
                      ? panels.collapseEffectSettings
                      : panels.expandEffectSettings
                  "
                >
                  <button
                    type="button"
                    :disabled="disabled"
                    :aria-expanded="effectsCtx.expandedIndex.value === index"
                    :aria-label="
                      effectsCtx.expandedIndex.value === index
                        ? panels.collapseEffectSettings
                        : panels.expandEffectSettings
                    "
                    data-property="effect-expand"
                    class="flex size-5 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded border border-border bg-input p-0"
                    @click="effectsCtx.toggleExpand(index)"
                  >
                    <FillSwatch
                      v-if="effectsCtx.isShadow(effect.type)"
                      :fill="effectPreview(effect)"
                      class="size-full border-0"
                    />
                    <icon-lucide-blend v-else class="size-3 text-muted" />
                  </button>
                </Tip>

                <AppSelect
                  class="min-w-0 flex-1"
                  :model-value="effect.type"
                  :options="
                    availableEffectOptions(
                      effectsCtx.effectOptions,
                      selectedNodes,
                      index,
                      effectPositions(index)
                    )
                  "
                  :label="panels.effects"
                  :disabled="disabled"
                  data-property="effect-type"
                  @update:model-value="
                    effectsCtx.updateType(
                      actions.patch,
                      activeNode,
                      index,
                      $event as Effect['type'],
                      effect
                    )
                  "
                />
              </div>
            </div>
          </PropertyItemRow>

          <div
            v-if="!disabled && effectsCtx.expandedIndex.value === index"
            class="flex flex-col gap-1.5 py-2"
            data-slot="effect-settings"
          >
            <EffectShaderControls
              v-if="effect.type === 'SHADER' && effect.shader"
              :shader="effect.shader"
              :index="index"
              :positions="effectPositions(index)"
              :patch="actions.patch"
              :flush="flush"
            />
            <PanelFieldGroup v-if="effect.type !== 'SHADER'" :label="panels.blendMode">
              <AppSelect
                :model-value="effect.blendMode ?? 'NORMAL'"
                :groups="blendModeGroups"
                :label="panels.blendMode"
                data-property="effect-blend-mode"
                @update:model-value="
                  commitDiscretePropertyListChange(flush, () =>
                    actions.patch(index, { blendMode: $event as Effect['blendMode'] })
                  )
                "
              />
            </PanelFieldGroup>
            <template v-if="effectsCtx.isShadow(effect.type)">
              <div class="flex items-center gap-1.5">
                <Tip :label="panels.xAxis">
                  <NumberField
                    icon="X"
                    :model-value="effect.offset.x"
                    data-property="effect-offset-x"
                    @update:model-value="
                      effectsCtx.scrubEffect(effectPositions(index) ?? index, {
                        offset: { ...effect.offset, x: $event }
                      })
                    "
                    @commit="
                      effectsCtx.commitEffect(effectPositions(index) ?? index, {
                        offset: { ...effect.offset, x: $event }
                      })
                    "
                    @cancel="effectsCtx.cancelEffect()"
                  />
                </Tip>
                <Tip :label="panels.yAxis">
                  <NumberField
                    icon="Y"
                    :model-value="effect.offset.y"
                    data-property="effect-offset-y"
                    @update:model-value="
                      effectsCtx.scrubEffect(effectPositions(index) ?? index, {
                        offset: { ...effect.offset, y: $event }
                      })
                    "
                    @commit="
                      effectsCtx.commitEffect(effectPositions(index) ?? index, {
                        offset: { ...effect.offset, y: $event }
                      })
                    "
                    @cancel="effectsCtx.cancelEffect()"
                  />
                </Tip>
              </div>

              <div class="flex items-center gap-1.5">
                <Tip :label="panels.radius">
                  <NumberField
                    icon="B"
                    :model-value="effect.radius"
                    :min="0"
                    data-property="effect-radius"
                    @update:model-value="
                      effectsCtx.scrubEffect(effectPositions(index) ?? index, { radius: $event })
                    "
                    @commit="
                      effectsCtx.commitEffect(effectPositions(index) ?? index, { radius: $event })
                    "
                    @cancel="effectsCtx.cancelEffect()"
                  />
                </Tip>
                <Tip :label="panels.spread">
                  <NumberField
                    icon="S"
                    :model-value="effect.spread"
                    data-property="effect-spread"
                    @update:model-value="
                      effectsCtx.scrubEffect(effectPositions(index) ?? index, { spread: $event })
                    "
                    @commit="
                      effectsCtx.commitEffect(effectPositions(index) ?? index, { spread: $event })
                    "
                    @cancel="effectsCtx.cancelEffect()"
                  />
                </Tip>
              </div>

              <div class="flex items-center gap-1.5">
                <ColorInput
                  class="min-w-0 flex-1"
                  :color="effect.color"
                  editable
                  @update="effectsCtx.updateColor(actions.patch, index, $event)"
                />
                <Tip :label="panels.opacity">
                  <NumberField
                    class="w-14"
                    suffix="%"
                    :model-value="Math.round(effect.color.a * 100)"
                    :min="0"
                    :max="100"
                    data-property="effect-opacity"
                    @update:model-value="
                      effectsCtx.scrubEffect(effectPositions(index) ?? index, {
                        color: { ...effect.color, a: Math.max(0, Math.min(1, $event / 100)) }
                      })
                    "
                    @commit="
                      effectsCtx.commitEffect(effectPositions(index) ?? index, {
                        color: { ...effect.color, a: Math.max(0, Math.min(1, $event / 100)) }
                      })
                    "
                    @cancel="effectsCtx.cancelEffect()"
                  />
                </Tip>
              </div>
            </template>

            <NumberField
              v-else-if="effect.type !== 'SHADER'"
              class="w-24 flex-none"
              icon="B"
              :model-value="effect.radius"
              :min="0"
              data-property="effect-radius"
              @update:model-value="
                effectsCtx.scrubEffect(effectPositions(index) ?? index, { radius: $event })
              "
              @commit="effectsCtx.commitEffect(effectPositions(index) ?? index, { radius: $event })"
              @cancel="effectsCtx.cancelEffect()"
            />
          </div>
        </div>
      </EffectOrderList>
    </PanelSection>
  </PropertyListRoot>
</template>
