<script setup lang="ts">
import { computed } from 'vue'

import type { Effect } from '@open-pencil/scene-graph'
import {
  fragmentShaderOf,
  type FragmentShader,
  type ShaderPreset
} from '@open-pencil/scene-graph/shaders'

import { useEditorStore } from '@/app/editor/active-store'
import ShaderSourcePicker from '@/components/fill-picker/shader/ShaderSourcePicker.vue'
import { commitDiscretePropertyListChange } from '@/components/inputs/blend-mode'
import { useDocumentEffectsControls } from '@/components/properties/effects/useDocumentEffectsControls'

const { shader, index, positions, patch, flush } = defineProps<{
  shader: FragmentShader
  index: number
  positions?: ReadonlyMap<string, number>
  patch: (index: number, changes: Partial<Effect>) => void
  flush: () => void
}>()
const store = useEditorStore()
const controls = useDocumentEffectsControls()
const owner = computed(() => JSON.stringify([index, ...store.state.selectedIds]))

function update(preset: ShaderPreset) {
  const shader = fragmentShaderOf(preset)
  if (shader) commitDiscretePropertyListChange(flush, () => patch(index, { shader }))
}

function scrub(preset: ShaderPreset) {
  const shader = fragmentShaderOf(preset)
  if (shader) controls.scrubEffect(positions ?? index, { shader })
}
</script>

<template>
  <ShaderSourcePicker
    :key="owner"
    :image="owner"
    :shader="shader"
    effect
    @update="update"
    @preview="scrub"
    @commit="controls.finishEffect()"
    @cancel="controls.cancelEffect()"
  />
</template>
