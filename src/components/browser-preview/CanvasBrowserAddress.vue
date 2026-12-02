<script setup lang="ts">
import { ref, useId, useTemplateRef, watch } from 'vue'

import { OPEN_PENCIL_PLUGIN_DATA, readPluginData } from '@open-pencil/scene-graph/plugin-data'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { supportsCanvasBrowsers } from '@/app/browser-preview/canvas/layers'
import { useEditorStore } from '@/app/editor/active-store'
import { appPreferences } from '@/app/settings/preferences/store'
import AppInput from '@/components/ui/input/AppInput.vue'

const { nodeId } = defineProps<{ nodeId: string }>()
const store = useEditorStore()
const address = useSceneComputed(() =>
  readPluginData(store.graph.getNode(nodeId)?.pluginData, OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl)
)
const editable = useSceneComputed(() => store.canvasBrowsers.canEditAddress(nodeId))
const labelId = useId()
const errorId = useId()
const input = useTemplateRef('input')
const draft = ref<string | number>('')
const error = ref('')

function reset() {
  draft.value = address.value ?? ''
  error.value = ''
}
watch(address, reset, { immediate: true })
watch(
  draft,
  () => {
    error.value = ''
  },
  { flush: 'sync' }
)

function accept(event: KeyboardEvent) {
  if (event.isComposing || event.repeat || !editable.value) return
  event.preventDefault()
  event.stopPropagation()
  try {
    store.canvasBrowsers.setAddress(
      nodeId,
      String(draft.value),
      appPreferences.value.browser.searchEngine
    )
    reset()
    input.value?.blur()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

function cancel(event: KeyboardEvent) {
  event.stopPropagation()
  reset()
  input.value?.blur()
}
</script>

<template>
  <div
    v-if="supportsCanvasBrowsers && address"
    class="grid gap-1.5 border-b border-panel-foreground/6 px-4 py-2"
    data-inspector-section="browser-address"
  >
    <label :for="labelId" class="text-[11px] font-medium text-panel-foreground"
      >Browser start URL</label
    >
    <AppInput
      :id="labelId"
      ref="input"
      v-model="draft"
      tone="panel"
      :readonly="!editable"
      :state="error ? 'invalid' : 'idle'"
      :aria-invalid="error ? true : undefined"
      :aria-describedby="error ? errorId : undefined"
      @enter="accept"
      @keydown.esc="cancel"
      @blur="reset"
    />
    <p v-if="error" :id="errorId" role="alert" class="text-xs text-error">{{ error }}</p>
  </div>
</template>
