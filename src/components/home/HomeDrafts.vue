<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { ref, watch } from 'vue'

import { IS_TAURI } from '@open-pencil/core/constants'
import { useRecoveryMessages } from '@open-pencil/vue/i18n'

import { recoveryRevision, type RecoverySnapshotMeta } from '@/app/document/recovery'
import { useDateFormat } from '@/app/i18n/date'
import { activeTab, listRecoverySnapshots, restoreRecoverySnapshot } from '@/app/tabs'
import DocumentEntry from '@/components/home/document/DocumentEntry.vue'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import AppPlaceholder from '@/components/ui/feedback/AppPlaceholder.vue'
import workspaceTheme from '@/theme/home/workspace'

const { query, view } = defineProps<{ query: string; view: 'grid' | 'list' }>()
const drafts = ref<RecoverySnapshotMeta[]>([])
const loading = ref(true)
const error = ref('')
const styles = tv(workspaceTheme)()
const recovery = useRecoveryMessages()
const dates = useDateFormat()
watch(
  [() => activeTab.value?.kind === 'home', recoveryRevision],
  async ([active], _previous, onCleanup) => {
    if (!active) return
    let current = true
    onCleanup(() => {
      current = false
    })
    loading.value = true
    error.value = ''
    try {
      const snapshots = await listRecoverySnapshots()
      if (current) drafts.value = snapshots.filter((snapshot) => snapshot.source === undefined)
    } catch (reason) {
      if (current) error.value = String(reason)
    } finally {
      if (current) loading.value = false
    }
  },
  { immediate: true }
)
async function restore(id: string) {
  try {
    await restoreRecoverySnapshot(id)
  } catch (reason) {
    error.value = String(reason)
  }
}
</script>
<template>
  <section aria-label="Drafts">
    <p v-if="!IS_TAURI" :class="styles.draftScope()">{{ recovery.browserScope }}</p>
    <AppAlert v-if="error" tone="error" heading="Could not open drafts" :description="error" />
    <AppPlaceholder v-else-if="loading" label="Loading drafts…" />
    <AppPlaceholder
      v-else-if="!drafts.length"
      label="No drafts yet"
      :description="IS_TAURI ? 'Your locally recovered designs appear here.' : undefined"
    />
    <div v-else :class="view === 'grid' ? styles.grid() : styles.list()">
      <DocumentEntry
        v-for="draft in drafts.filter((item) =>
          item.documentName.toLocaleLowerCase().includes(query)
        )"
        :key="draft.id"
        :view="view"
        :name="draft.documentName"
        :metadata="dates.format(draft.updatedAt, 'dateTime')"
        @open="restore(draft.id)"
      />
    </div>
  </section>
</template>
