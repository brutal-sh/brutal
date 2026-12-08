<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef } from 'vue'

import { useI18n } from '@open-pencil/vue/i18n'

import type { EditorStore } from '@/app/editor/session'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppDialog from '@/components/ui/dialog/AppDialog.vue'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import AppInput from '@/components/ui/input/AppInput.vue'

const { common, files, rename } = useI18n()
const source = shallowRef<{ store: EditorStore; path: string }>()
const draft = ref<string | number>('')
const name = computed(() => String(draft.value).trim())
const error = ref('')
const busy = ref(false)
const visible = ref(false)
const input = useTemplateRef('input')
const open = computed({
  get: () => visible.value,
  set: (value: boolean) => {
    if (!busy.value) visible.value = value
  }
})

function show(store: EditorStore) {
  const path = store.getLocalRenamePath()
  if (!path || store.state.preparation) return
  source.value = { store, path }
  draft.value = store.state.documentName
  error.value = ''
  open.value = true
}

function focus(event: Event) {
  event.preventDefault()
  input.value?.focus()
  input.value?.select()
}

async function submit() {
  const target = source.value
  if (!target || !name.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    if (await target.store.renameLocalDocument(target.path, name.value)) visible.value = false
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busy.value = false
  }
}

defineExpose({ show })
</script>

<template>
  <AppDialog
    v-model:open="open"
    :heading="files.renameDocument"
    :show-close="false"
    size="sm"
    @open-auto-focus="focus"
  >
    <AppInput
      ref="input"
      v-model="draft"
      :aria-label="files.renameFileName"
      :disabled="busy"
      :state="error ? 'invalid' : 'idle'"
      :aria-invalid="!!error"
      class="w-full"
      @enter="submit"
    />
    <AppAlert
      v-if="error"
      tone="error"
      :heading="files.renameFileFailed"
      :description="error"
      class="mt-3"
    />
    <template #footer>
      <AppButton color="neutral" variant="outline" :disabled="busy" @click="open = false">
        {{ common.cancel }}
      </AppButton>
      <AppButton color="primary" :disabled="!name || busy" :loading="busy" @click="submit">
        {{ rename.title }}
      </AppButton>
    </template>
  </AppDialog>
</template>
