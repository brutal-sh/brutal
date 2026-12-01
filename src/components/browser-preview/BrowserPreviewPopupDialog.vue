<script setup lang="ts">
import { computed, onMounted, onScopeDispose, shallowRef, watch } from 'vue'

import { useCommonMessages } from '@open-pencil/vue/i18n'

import {
  createCanvasBrowserSession,
  placeCanvasBrowser,
  supportsCanvasBrowsers
} from '@/app/browser-preview/canvas-layers'
import {
  listenBrowserPopups,
  resolveBrowserPopup,
  type BrowserPopupChoice,
  type BrowserPopupNotice
} from '@/app/browser-preview/popups'
import { useEditorStore } from '@/app/editor/active-store'
import AppButton from '@/components/ui/button/AppButton.vue'
import { AppDialog } from '@/components/ui/dialog'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import { useHeldContent } from '@/components/ui/overlay/held'

const store = useEditorStore()
const common = useCommonMessages()
const notice = shallowRef<BrowserPopupNotice>()
const shown = useHeldContent(notice)
const choice = shallowRef<BrowserPopupChoice>()
const error = shallowRef('')
const open = computed(() => notice.value !== undefined)
let disposed = false
let stop: (() => void) | undefined

function cancel() {
  const current = notice.value
  notice.value = undefined
  if (current) void resolveBrowserPopup(current.id, 'cancel').catch(() => undefined)
}

async function choose(destination: Exclude<BrowserPopupChoice, 'cancel'>) {
  const current = notice.value
  if (!current || choice.value || error.value) return
  const page = store.state.currentPageId
  choice.value = destination
  try {
    const target = await resolveBrowserPopup(current.id, destination)
    if (disposed || notice.value !== current || page !== store.state.currentPageId) return
    if (target) {
      const id = placeCanvasBrowser(store, target, `Browser · ${current.origin}`)
      if (!id) throw new Error('The active page cannot accept another browser.')
      store.canvasBrowsers.adopt(id, target, createCanvasBrowserSession(target))
    }
    notice.value = undefined
  } catch (reason) {
    if (notice.value === current) error.value = String(reason)
  } finally {
    choice.value = undefined
  }
}

if (supportsCanvasBrowsers) {
  onMounted(async () => {
    try {
      const unsubscribe = await listenBrowserPopups(
        (next) => {
          if (disposed) {
            void resolveBrowserPopup(next.id, 'cancel').catch(() => undefined)
            return
          }
          error.value = ''
          notice.value = next
        },
        (id) => {
          if (notice.value?.id === id) notice.value = undefined
        }
      )
      if (disposed) unsubscribe()
      else stop = unsubscribe
    } catch (reason) {
      console.warn('[Browser popups]', reason)
    }
  })
  watch(() => store.state.currentPageId, cancel)
  onScopeDispose(() => {
    disposed = true
    cancel()
    stop?.()
  })
}
</script>

<template>
  <AppDialog
    :open="open"
    heading="Open a browser link"
    description="Choose where this page should open."
    :close-label="common.close"
    :show-close="choice === undefined"
    size="sm"
    @update:open="(visible) => !visible && choice === undefined && cancel()"
  >
    <p class="mb-4 break-all text-sm text-muted">{{ shown?.origin }}</p>
    <AppAlert v-if="error" tone="error" heading="Could not open the page" :description="error" />
    <div v-else class="grid gap-2">
      <AppButton
        variant="outline"
        :loading="choice === 'here'"
        :disabled="choice !== undefined"
        @click="choose('here')"
      >
        This browser
      </AppButton>
      <AppButton
        variant="outline"
        :loading="choice === 'canvas'"
        :disabled="choice !== undefined || store.state.readOnly"
        @click="choose('canvas')"
      >
        New canvas browser
      </AppButton>
      <AppButton
        variant="outline"
        :loading="choice === 'window'"
        :disabled="choice !== undefined"
        @click="choose('window')"
      >
        Separate window
      </AppButton>
    </div>
    <template #footer>
      <AppButton variant="outline" :disabled="choice !== undefined" @click="cancel">
        {{ common.cancel }}
      </AppButton>
    </template>
  </AppDialog>
</template>
