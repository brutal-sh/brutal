<script setup lang="ts">
import { computed, ref } from 'vue'

import {
  missingPenLibraries,
  penLibraryName,
  recoverPenLibrary
} from '@/app/document/io/pen-library-recovery'
import { useActiveEditorStoreRef } from '@/app/editor/active-store'
import { useNotificationMessages } from '@/app/i18n/notifications'
import { toast } from '@/app/shell/ui'
import { isTauri } from '@/app/tauri/env'

const active = useActiveEditorStoreRef()
const messages = useNotificationMessages()
const busy = ref(false)
const missing = computed(() => {
  const store = active.value
  if (!store || !isTauri() || !store.getDocumentFilePath()?.toLowerCase().endsWith('.pen'))
    return []
  void store.state.sceneVersion
  return Object.entries(missingPenLibraries(store.graph) ?? {})
})

async function reconnect(alias: string) {
  const store = active.value
  if (!store || busy.value) return
  busy.value = true
  try {
    await recoverPenLibrary(store, alias)
  } catch (error) {
    toast.error(
      messages.value.operationFailed({
        error: error instanceof Error ? error.message : String(error)
      })
    )
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div
    v-if="missing.length"
    data-test-id="pen-library-recovery"
    class="border-b border-warning-border bg-warning-bg text-xs text-warning"
  >
    <div
      v-for="[alias, source] in missing"
      :key="alias"
      class="flex items-center gap-2 px-3 py-1.5"
    >
      <icon-lucide-triangle-alert aria-hidden="true" class="size-3.5 shrink-0" />
      <span class="min-w-0 flex-1 truncate" role="status">
        {{ messages.penLibraryStillMissing({ name: penLibraryName(source) }) }}
      </span>
      <button
        type="button"
        :aria-label="messages.locatePenLibrary({ name: penLibraryName(source) })"
        class="shrink-0 rounded px-1.5 py-0.5 font-medium text-warning-action transition-colors hover:bg-warning/20 disabled:opacity-50"
        :disabled="busy || active?.state.readOnly"
        @click="reconnect(alias)"
      >
        {{ messages.locatePenLibraryAction }}
      </button>
    </div>
  </div>
</template>
