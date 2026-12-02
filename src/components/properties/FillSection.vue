<script setup lang="ts">
import type { Fill, SceneNode } from '@open-pencil/scene-graph'
import { colorToHexRaw } from '@open-pencil/scene-graph/color'
import type { Color, Size } from '@open-pencil/scene-graph/primitives'
import { shaderOfPaint } from '@open-pencil/scene-graph/shaders'
import { resolvedPaintBindings } from '@open-pencil/scene-graph/variables'
import { useColorBindingProvider } from '@open-pencil/vue/controls/binding-provider'
import { useFillControls } from '@open-pencil/vue/controls/fill'
import { useOkHCL } from '@open-pencil/vue/controls/okhcl'
import { useShaderPaintEditing } from '@open-pencil/vue/controls/shader'
import { useI18n } from '@open-pencil/vue/i18n'
import {
  BindableValueRoot,
  type BindableValueActions
} from '@open-pencil/vue/primitives/BindableValue'

import { useEditorStore } from '@/app/editor/active-store'
import FillPicker from '@/components/fill-picker/FillPicker.vue'
import {
  commitDiscretePropertyListChange,
  useBlendModeGroups
} from '@/components/inputs/blend-mode'
import PaintField from '@/components/inputs/PaintField.vue'
import VariableBindingPicker from '@/components/properties/binding/VariableBindingPicker.vue'
import { fillLabel } from '@/components/properties/fill-label'
import PropertyItemRow from '@/components/properties/item-list/PropertyItemRow.vue'
import {
  applyPaintMutation,
  cancelPaintMutation,
  commitPaintMutation,
  commitPaintSetting,
  remapMeshColorBindings,
  meshPaintWithSourceColors,
  paintBindingTargets
} from '@/components/properties/paint/binding'
import { useGradientEditing } from '@/components/properties/paint/gradient-edit'
import { createFillOkhclAdapter } from '@/components/properties/paint/okhcl'
import PaintValue from '@/components/properties/paint/PaintValue.vue'
import PropertyListRoot from '@/components/properties/PropertyListRoot.vue'
import { useSharedStylePicker } from '@/components/properties/shared-style/useSharedStylePicker'
import IconButton from '@/components/ui/button/IconButton.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import PanelSection from '@/components/ui/panel/PanelSection.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

const fillCtx = useFillControls()
const { compact = false } = defineProps<{ compact?: boolean }>()
const store = useEditorStore()
const shaderEditing = useShaderPaintEditing(store)
const okhcl = useOkHCL()
const gradients = useGradientEditing()

/** Opening a paint's picker shows its gradient handles on the canvas; closing commits the edit. */
function onPickerOpenChange(
  nodeIds: readonly string[],
  index: number,
  open: boolean,
  binding: BindableValueActions<Color>
) {
  gradients.setOpen(gradients.target(nodeIds, 'fills', index), open)
  if (!open) commitPaintMutation(binding)
}
const colorProvider = useColorBindingProvider()
const { panels, common } = useI18n()
const blendModeGroups = useBlendModeGroups()
const {
  visible: stylesVisible,
  hasStyle,
  value: styleValue,
  options: styleOptions,
  update: updateStyle
} = useSharedStylePicker('fill')

/** The shader a fill of the layer the panel shows draws, if it draws one. */
function fillShader(node: SceneNode | null, fill: Fill) {
  return node ? shaderOfPaint(node, fill) : null
}

function displayFill(
  fill: Fill,
  resolvedColor: Color | undefined,
  node: SceneNode | null,
  index: number
): Fill {
  if (fill.type === 'GRADIENT_MESH' && node)
    return resolvedPaintBindings(store.graph, node).fills?.[index] ?? fill
  return fill.type === 'SOLID' && resolvedColor ? { ...fill, color: resolvedColor } : fill
}

function startCrop(nodeId: string, index: number, image: Size, restoreFocus: () => void) {
  store.imageCrop.start(nodeId, index, image, restoreFocus)
}

function updatePickerFill(
  binding: BindableValueActions<Color>,
  flush: () => void,
  nextFill: Fill,
  update: (fill: Fill) => void
) {
  applyPaintMutation(binding, flush, () => update(nextFill))
}

function updateSolidColor(
  binding: BindableValueActions<Color>,
  flush: () => void,
  fill: Fill,
  color: Color,
  update: (fill: Fill) => void
) {
  if (fill.type !== 'SOLID') return
  if (applyPaintMutation(binding, flush, () => update({ ...fill, color })))
    commitPaintMutation(binding)
}
</script>

<template>
  <PropertyListRoot
    v-slot="{ items, isMixed, activeNode, selectedNodeIds, flush, actions }"
    prop-key="fills"
    :label="panels.fill"
  >
    <PanelSection :label="panels.fill" :empty="!isMixed && items.length === 0">
      <template #actions>
        <AppSelect
          v-if="stylesVisible && !hasStyle"
          :model-value="styleValue"
          :options="styleOptions"
          @update:model-value="updateStyle"
        >
          <template #trigger>
            <IconButton :label="panels.fillStyle" data-property="fill-style"
              ><icon-lucide-layout-grid class="size-3.5"
            /></IconButton>
          </template>
        </AppSelect>
        <IconButton :label="panels.addFill" @click="actions.add({ ...fillCtx.defaultFill })">
          <icon-lucide-plus class="size-3.5" />
        </IconButton>
      </template>

      <AppSelect
        v-if="stylesVisible && hasStyle"
        :model-value="styleValue"
        :options="styleOptions"
        :label="panels.fillStyle"
        data-property="fill-style"
        class="mb-1.5"
        @update:model-value="updateStyle"
      />

      <p v-if="isMixed" class="text-[11px] text-muted">{{ panels.mixedFillsHelp }}</p>

      <div v-for="(fill, index) in items" :key="`${index}:${fill.visible ? 'visible' : 'hidden'}`">
        <PropertyItemRow
          class="items-start"
          prop-key="fills"
          :index="index"
          :visibility-label="panels.toggleVisibility"
          :remove-label="panels.removeFill"
        >
          <BindableValueRoot
            v-slot="binding"
            :provider="colorProvider"
            :targets="paintBindingTargets(selectedNodeIds, 'fills', index)"
            :value="fill.color"
            batch-label="Change fill color"
          >
            <PaintField
              :compact="compact"
              :bound="binding.state === 'bound'"
              class="w-full flex-none"
              :opacity="fill.opacity"
              :opacity-label="panels.opacity"
              @update:opacity="actions.patch(index, { opacity: $event })"
            >
              <template #preview>
                <FillPicker
                  :key="selectedNodeIds.join(':')"
                  :compact="compact"
                  :fill="displayFill(fill, binding.resolvedValue, activeNode, index)"
                  :okhcl="createFillOkhclAdapter(okhcl, activeNode, index)"
                  :shader="fillShader(activeNode, fill)"
                  :layer-size="selectedNodeIds.length === 1 ? activeNode : null"
                  :edit-crop="
                    selectedNodeIds.length === 1 && activeNode && !activeNode.locked
                      ? (image, restoreFocus) =>
                          startCrop(activeNode.id, index, image, restoreFocus)
                      : undefined
                  "
                  :keep-open="gradients.pressesHandle"
                  :mesh-points="
                    gradients.meshOptions(gradients.target(selectedNodeIds, 'fills', index)).points
                  "
                  @update:mesh-points="
                    gradients.setMeshPoints(
                      gradients.target(selectedNodeIds, 'fills', index),
                      $event
                    )
                  "
                  :mesh-mirrored="
                    gradients.meshOptions(gradients.target(selectedNodeIds, 'fills', index))
                      .mirrored
                  "
                  :mesh-outline="
                    gradients.meshOptions(gradients.target(selectedNodeIds, 'fills', index)).outline
                  "
                  @update:mesh-mirrored="
                    gradients.setMeshOption(
                      gradients.target(selectedNodeIds, 'fills', index),
                      'meshMirrored',
                      $event
                    )
                  "
                  @update:mesh-outline="
                    gradients.setMeshOption(
                      gradients.target(selectedNodeIds, 'fills', index),
                      'meshOutline',
                      $event
                    )
                  "
                  :active-stop="gradients.stop(gradients.target(selectedNodeIds, 'fills', index))"
                  @update:active-stop="
                    gradients.setStop(gradients.target(selectedNodeIds, 'fills', index), $event)
                  "
                  @update="
                    (next, sources) =>
                      updatePickerFill(binding.actions, flush, next, (paint) => {
                        actions.update(index, meshPaintWithSourceColors(paint, fill, sources))
                        remapMeshColorBindings(store, selectedNodeIds, 'fills', index, sources)
                      })
                  "
                  @update-shader="store.setShaderPaint(selectedNodeIds, 'fills', index, $event)"
                  @preview-shader="shaderEditing.update(selectedNodeIds, 'fills', index, $event)"
                  @commit-shader="shaderEditing.commit"
                  @cancel-shader="shaderEditing.cancel"
                  @update-blend-mode="
                    commitPaintSetting(binding.actions, flush, () =>
                      actions.patch(index, { blendMode: $event })
                    )
                  "
                  @open-change="onPickerOpenChange(selectedNodeIds, index, $event, binding.actions)"
                  @cancel="cancelPaintMutation(binding.actions)"
                />
              </template>

              <template #value>
                <PaintValue
                  v-if="fill.type === 'SOLID'"
                  :color="fill.color"
                  :resolved-color="binding.resolvedValue"
                  :variable-name="binding.variable?.name ?? binding.bindingId"
                  :unavailable-label="
                    binding.state === 'unresolved' ? panels.unresolvedVariable : undefined
                  "
                  :label="panels.fill"
                  @update="
                    updateSolidColor(binding.actions, flush, fill, $event, (next) =>
                      actions.update(index, next)
                    )
                  "
                />
                <span v-else class="min-w-0 flex-1 truncate font-mono text-xs text-surface">
                  {{ fillLabel(fill, undefined, fillShader(activeNode, fill)) }}
                </span>
              </template>

              <template v-if="fill.type === 'SOLID'" #binding>
                <VariableBindingPicker
                  :trigger-label="panels.applyVariable"
                  :search-placeholder="common.search"
                  :empty-label="panels.noVariablesFound"
                  :detach-label="panels.detachVariable"
                  :create-label="
                    panels.createColorVariable({ value: `#${colorToHexRaw(fill.color)}` })
                  "
                  :create-name-placeholder="panels.variableName"
                  :create-submit-label="panels.create"
                />
              </template>
            </PaintField>
          </BindableValueRoot>

          <template v-if="!compact" #details>
            <PanelFieldGroup :label="panels.blendMode">
              <AppSelect
                :model-value="fill.blendMode ?? 'NORMAL'"
                :groups="blendModeGroups"
                :label="panels.blendMode"
                data-property="fill-blend-mode"
                @update:model-value="
                  commitDiscretePropertyListChange(flush, () =>
                    actions.patch(index, { blendMode: $event as Fill['blendMode'] })
                  )
                "
              />
            </PanelFieldGroup>
          </template>
        </PropertyItemRow>
      </div>
    </PanelSection>
  </PropertyListRoot>
</template>
