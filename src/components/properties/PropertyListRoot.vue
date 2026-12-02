<script setup lang="ts" generic="K extends PropertyListKey">
import type { VNode } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'
import { useEditorPropertyList } from '@open-pencil/vue/controls/property-list'
import {
  PropertyListRoot as HeadlessPropertyListRoot,
  type PropertyListKey,
  type PropertyListRootSlotProps
} from '@open-pencil/vue/primitives/PropertyList'

const {
  propKey,
  label,
  sharedEffects = false
} = defineProps<{
  propKey: K
  label?: string
  sharedEffects?: boolean
}>()
defineSlots<{
  default?(
    props: PropertyListRootSlotProps<K> & {
      isMulti: boolean
      activeNode: SceneNode | null
      selectedNodes: SceneNode[]
      selectedNodeIds: string[]
      effectPositions: (index: number) => ReadonlyMap<string, number> | undefined
      flush: () => void
    }
  ): VNode[]
}>()

const context = useEditorPropertyList(propKey, { sharedEffects })
</script>

<template>
  <HeadlessPropertyListRoot
    v-if="context.active.value"
    v-slot="slotProps"
    :prop-key="propKey"
    :label="label"
    :items="context.items.value"
    :mixed="context.isMixed.value"
    :disabled="context.disabled.value"
    @add="context.actions.add"
    @remove="context.actions.remove"
    @update="context.actions.update"
    @patch="context.actions.patch"
    @toggle-visibility="context.actions.toggleVisibility"
    @reorder="context.actions.reorder"
  >
    <slot
      v-bind="slotProps"
      :is-multi="context.isMulti.value"
      :active-node="context.activeNode.value"
      :selected-nodes="context.selectedNodes.value"
      :selected-node-ids="context.selectedNodeIds.value"
      :effect-positions="context.effectPositions"
      :flush="context.flush"
    />
  </HeadlessPropertyListRoot>
</template>
