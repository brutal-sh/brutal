<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'

import { useAIMessages } from '@open-pencil/vue/i18n'

import { isHistoryReference, type ChatReference } from '@/app/ai/chat/references/link'
import { openReference, resolveReference } from '@/app/ai/chat/references/resolve'
import { useAIChat } from '@/app/ai/chat/use'
import { foundSkills } from '@/app/ai/skills/library'
import {
  getActiveEditorStoreOrNull,
  useActiveEditorStoreRef,
  type EditorStore
} from '@/app/editor/active-store'
import { notificationMessages } from '@/app/i18n/notifications'
import { toast } from '@/app/shell/ui'
import { CHAT_NODES_LIVE, OPEN_CHAT_REFERENCE } from '@/components/chat/tool/context'
import { chatReferenceTheme } from '@/components/chat/ui'
import { sceneNodeIcon } from '@/components/icons'

/**
 * A resource named in chat text. In the transcript it shows its target when
 * clicked; in the composer it is part of the text and only shows what it names.
 */
const { reference, interactive = true } = defineProps<{
  reference: ChatReference
  interactive?: boolean
}>()

const ai = useAIMessages()
const ui = chatReferenceTheme()
const live = inject(CHAT_NODES_LIVE, ref(true))
const activeStore = useActiveEditorStoreRef()
const openChatReference = inject(OPEN_CHAT_REFERENCE, undefined)
const { historyReferences } = useAIChat()
const fromHistory = computed(() => isHistoryReference(reference.kind))

const resolved = computed(() => {
  if (fromHistory.value) {
    const name = historyReferences.name(reference)
    return { ...reference, name: name ?? reference.label, present: name !== undefined, node: null }
  }
  const store = activeStore.value
  // The graph is not reactive; the scene version changes with every edit to it.
  void store?.state.sceneVersion
  const skillNames = new Set(foundSkills.value.skills.map((skill) => skill.name))
  return resolveReference(live.value ? (store ?? null) : null, reference, skillNames)
})

const label = computed(() => {
  const target = { name: resolved.value.name }
  switch (reference.kind) {
    case 'chat':
      return ai.value.openChatReference(target)
    case 'document':
      return ai.value.openDocumentReference(target)
    case 'skill':
      return ai.value.openSkillSettings(target)
    default:
      return ai.value.showNodeOnCanvas(target)
  }
})

let highlighted: { store: EditorStore; id: string } | null = null

/** Pointing at a layer's chip outlines the layer on the canvas. */
function highlight() {
  const store = activeStore.value
  if (
    !store ||
    (reference.kind !== 'node' && reference.kind !== 'browser') ||
    !resolved.value.present
  )
    return
  highlighted = { store, id: reference.id }
  store.setHoveredNode(reference.id)
}

function clearHighlight() {
  const previous = highlighted
  highlighted = null
  if (previous && previous.store.state.hoveredNodeId === previous.id)
    previous.store.setHoveredNode(null)
}

watch(
  [activeStore, () => reference.kind, () => reference.id, () => resolved.value.present],
  clearHighlight
)
onBeforeUnmount(clearHighlight)

async function open() {
  if (reference.kind === 'chat') {
    if (resolved.value.present && openChatReference) openChatReference(reference.id)
    else toast.error(ai.value.chatReferenceUnavailable)
    return
  }
  if (reference.kind === 'document') {
    const opened = await historyReferences.openDocument(reference.id).catch(() => false)
    if (!opened) toast.error(ai.value.chatReferenceUnavailable)
    return
  }
  const store = getActiveEditorStoreOrNull()
  if (!store || !resolved.value.present) return
  try {
    await openReference(store, reference)
  } catch (error) {
    // A newer page switch supersedes this one.
    if (error instanceof Error && error.name === 'AbortError') return
    toast.error(
      notificationMessages.get().operationFailed({
        error: error instanceof Error ? error.message : String(error)
      })
    )
  }
}
</script>

<template>
  <component
    :is="interactive ? 'button' : 'span'"
    :type="interactive ? 'button' : undefined"
    :class="ui.root()"
    :disabled="interactive && !fromHistory && !resolved.present ? true : undefined"
    :aria-description="fromHistory && !resolved.present ? ai.chatReferenceUnavailable : undefined"
    :aria-label="interactive ? label : undefined"
    :data-present="resolved.present"
    :data-reference-kind="reference.kind"
    data-slot="chat-reference"
    @click="interactive && void open()"
    @pointerenter="highlight"
    @pointerleave="clearHighlight"
  >
    <icon-lucide-globe v-if="reference.kind === 'browser'" :class="ui.icon()" aria-hidden="true" />
    <component
      :is="sceneNodeIcon(resolved.node)"
      v-else-if="resolved.node"
      :class="ui.icon()"
      aria-hidden="true"
    />
    <icon-lucide-message-square
      v-else-if="reference.kind === 'chat'"
      :class="ui.icon()"
      aria-hidden="true"
    />
    <icon-lucide-file-text
      v-else-if="reference.kind === 'document'"
      :class="ui.icon()"
      aria-hidden="true"
    />
    <icon-lucide-file v-else-if="reference.kind === 'page'" :class="ui.icon()" aria-hidden="true" />
    <icon-lucide-book-open
      v-else-if="reference.kind === 'skill'"
      :class="ui.icon()"
      aria-hidden="true"
    />
    <icon-lucide-crosshair v-else :class="ui.icon()" aria-hidden="true" />
    <span :class="ui.label()">{{ resolved.name }}</span>
  </component>
</template>
