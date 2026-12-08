<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'

import { useAIMessages, useCommonMessages } from '@open-pencil/vue/i18n'

import { placeLiveCanvasBrowser, supportsCanvasBrowsers } from '@/app/browser-preview/canvas/layers'
import { previewURL } from '@/app/browser-preview/schema'
import { useActiveEditorStoreRef, useEditorStore } from '@/app/editor/active-store'
import { openExternalLink } from '@/app/shell/ui'
import AppButton from '@/components/ui/button/AppButton.vue'
import { AppDialog } from '@/components/ui/dialog'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import { useHeldContent } from '@/components/ui/overlay/held'

const { openSidebar } = defineProps<{ openSidebar: (url: string) => Promise<void> }>()
const store = useEditorStore()
const activeStore = useActiveEditorStoreRef()
const ai = useAIMessages()
const common = useCommonMessages()

type Destination = 'canvas' | 'sidebar' | 'system'

const target = shallowRef<{ url: string; trigger: HTMLAnchorElement }>()
const shown = useHeldContent(target)
const open = computed(() => target.value !== undefined)
const opening = ref<Destination>()
const failed = ref(false)

function show(input: string, trigger: HTMLAnchorElement): boolean {
  if (target.value || opening.value) return false
  try {
    target.value = { url: previewURL(input), trigger }
    failed.value = false
    return true
  } catch {
    return false
  }
}

function cancel() {
  if (!opening.value) target.value = undefined
}
watch(
  () => store.state.currentPageId,
  () => {
    target.value = undefined
  }
)

function restoreFocus(event: Event) {
  const trigger = shown.value?.trigger
  if (!trigger?.isConnected) return
  event.preventDefault()
  trigger.focus({ preventScroll: true })
}

async function choose(destination: Destination) {
  const current = target.value
  if (!current || opening.value) return
  const page = store.state.currentPageId
  const isCurrent = () => activeStore.value === store && store.state.currentPageId === page
  opening.value = destination
  failed.value = false
  try {
    if (destination === 'canvas') {
      if (!placeLiveCanvasBrowser(store, current.url)) {
        failed.value = true
        return
      }
    } else if (destination === 'sidebar') {
      // The dock hides its native view while the chooser covers it.
      target.value = undefined
      await nextTick()
      if (isCurrent()) await openSidebar(current.url)
    } else await openExternalLink(current.url)
    if (target.value === current) target.value = undefined
  } catch {
    if (isCurrent()) {
      target.value = current
      failed.value = true
    }
  } finally {
    opening.value = undefined
  }
}

defineExpose({ show })
</script>

<template>
  <AppDialog
    :open="open"
    :heading="ai.chatWebLinkTitle"
    :description="shown?.url"
    :close-label="common.close"
    :show-close="!opening"
    size="sm"
    class="[&_[data-slot=dialog-description]]:break-all"
    @update:open="(visible) => !visible && cancel()"
    @close-auto-focus="restoreFocus"
  >
    <AppAlert v-if="failed" class="mb-3" tone="error" :heading="ai.chatWebLinkError" />
    <div class="grid gap-2">
      <AppButton
        v-if="supportsCanvasBrowsers && !store.state.readOnly"
        variant="outline"
        :disabled="!!opening"
        :loading="opening === 'canvas'"
        @click="choose('canvas')"
        >{{ ai.chatWebLinkCanvas }}</AppButton
      >
      <AppButton
        variant="outline"
        :disabled="!!opening"
        :loading="opening === 'sidebar'"
        @click="choose('sidebar')"
        >{{ ai.chatWebLinkSidebar }}</AppButton
      >
      <AppButton
        variant="outline"
        :disabled="!!opening"
        :loading="opening === 'system'"
        @click="choose('system')"
        >{{ ai.chatWebLinkSystem }}</AppButton
      >
    </div>
    <template #footer>
      <AppButton variant="ghost" :disabled="!!opening" @click="cancel">{{
        common.cancel
      }}</AppButton>
    </template>
  </AppDialog>
</template>
