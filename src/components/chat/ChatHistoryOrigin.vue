<script setup lang="ts">
import { computed, onScopeDispose, ref } from 'vue'

import { useI18n } from '@open-pencil/vue/i18n'

import { canOpenChatOrigin, openChatOrigin } from '@/app/ai/chat/history/origin'
import type { ConversationMeta } from '@/app/ai/chat/history/types'
import { useAIChat } from '@/app/ai/chat/use'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'

const { origin } = defineProps<{
  origin: Pick<ConversationMeta, 'id' | 'documentId' | 'documentName'>
}>()
const { history } = useAIChat()
const { ai } = useI18n()
const pending = ref(false)
const failed = ref(false)
const canOpen = computed(() => canOpenChatOrigin(origin.documentId))
let active = true
onScopeDispose(() => {
  active = false
})

async function openSource() {
  if (pending.value) return
  pending.value = true
  try {
    const { id, documentId } = origin
    const opened = await openChatOrigin(documentId, () => active)
    if (opened) await history.open(id, { sourceDocumentId: documentId })
    else failed.value = true
  } catch {
    failed.value = true
  } finally {
    pending.value = false
  }
}

async function locateSource() {
  if (pending.value) return
  pending.value = true
  try {
    const { openFileDialog } = await import('@/app/shell/menu/files')
    if (active) await openFileDialog()
  } catch {
    failed.value = true
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <AppAlert
    class="mx-3 mb-2"
    :tone="failed ? 'warning' : 'info'"
    :heading="
      failed
        ? ai.chatOriginFailed({ name: origin.documentName })
        : ai.chatOriginDocument({ name: origin.documentName })
    "
    :description="failed ? ai.chatOriginRecovery : ai.chatReadOnly"
    :ui="{ heading: 'break-words' }"
  >
    <template v-if="canOpen || failed" #actions>
      <AppButton v-if="canOpen" size="xs" variant="outline" :disabled="pending" @click="openSource">
        {{ ai.chatOriginOpen }}
      </AppButton>
      <AppButton v-if="failed" size="xs" :disabled="pending" @click="locateSource">
        {{ ai.chatOriginLocate }}
      </AppButton>
    </template>
  </AppAlert>
</template>
