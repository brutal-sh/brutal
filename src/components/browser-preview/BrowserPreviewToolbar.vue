<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'

import { canPlaceCanvasBrowser, supportsCanvasBrowsers } from '@/app/browser-preview/canvas/layers'
import type { BrowserCaptureScope } from '@/app/browser-preview/capture'
import {
  previewAddressLabel,
  type PreviewAction,
  type PreviewPreset,
  type PreviewStatus
} from '@/app/browser-preview/schema'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import theme from '@/theme/browser-preview'

import BrowserPreviewCapture from './BrowserPreviewCapture.vue'
import BrowserPreviewHistory from './BrowserPreviewHistory.vue'
import BrowserPreviewMore from './BrowserPreviewMore.vue'
import BrowserPreviewPickerButton from './picker/BrowserPreviewPickerButton.vue'

const { busy, status, device, nextDevice, selected, readOnly, zoom, prepare, compact } =
  defineProps<{
    busy: boolean
    attached?: boolean
    status: PreviewStatus | null
    device: PreviewPreset
    nextDevice: PreviewPreset
    selected: boolean
    readOnly: boolean
    zoom: number
    prepare: () => Promise<boolean>
    compact?: boolean
  }>()
const address = defineModel<string>('address', { required: true })
const codingMode = defineModel<boolean>('codingMode', { required: true })
const emit = defineEmits<{
  navigate: []
  suggestion: [url: string]
  action: [action: PreviewAction]
  external: [folder?: boolean]
  place: []
  worktree: []
  cycle: []
  clearPage: []
  import: []
  capture: [scope: BrowserCaptureScope]
  zoom: [value: number]
  clear: []
  close: []
}>()
const ui = tv(theme)()
const inputId = useId()
const addressField = useTemplateRef<InstanceType<typeof AppInput>>('addressField')
const addressFocused = ref(false)
const pickerButton = useTemplateRef<InstanceType<typeof BrowserPreviewPickerButton>>('pickerButton')
const displayedAddress = computed({
  get: () => (addressFocused.value ? address.value : previewAddressLabel(address.value)),
  set: (value: string | number) => {
    address.value = String(value)
  }
})
async function selectAddress() {
  addressFocused.value = true
  await nextTick()
  addressField.value?.select()
}
function focusAddress() {
  addressField.value?.focus()
  addressField.value?.select()
}
function captureAddressFocus() {
  const input = document.activeElement
  if (!(input instanceof HTMLInputElement) || input.id !== inputId) return
  const { selectionStart, selectionEnd, selectionDirection } = input
  return async () => {
    const active = document.activeElement
    if (!input.isConnected || (active !== input && active !== document.body)) return
    input.focus({ preventScroll: true })
    // The usual focus handler selects the full address after its display updates.
    await nextTick()
    if (document.activeElement === input && selectionStart !== null && selectionEnd !== null) {
      input.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? 'none')
    }
  }
}
watch(
  () => status?.failedUrl ?? status?.url,
  (url) => {
    if (url && document.activeElement?.id !== inputId) address.value = url
  }
)
defineExpose({
  focusAddress,
  captureAddressFocus,
  focusPicker: () => pickerButton.value?.focus()
})
</script>

<template>
  <div role="toolbar" aria-label="Browser View controls" :class="ui.toolbar()">
    <div :class="ui.navigation()">
      <BrowserPreviewPickerButton
        ref="pickerButton"
        :disabled="
          busy || !status || status.loading || status.navigationFailed || !!status.documentRelative
        "
        @focus-page="emit('action', 'focus')"
      />
      <IconButton
        label="Back"
        size="sm"
        :disabled="busy || !status || status.canGoBack === false"
        @click="emit('action', 'back')"
        ><icon-lucide-arrow-left class="size-3.5"
      /></IconButton>
      <IconButton
        label="Forward"
        size="sm"
        :disabled="busy || !status || status.canGoForward === false"
        @click="emit('action', 'forward')"
        ><icon-lucide-arrow-right class="size-3.5"
      /></IconButton>
      <IconButton
        label="Reload"
        size="sm"
        :disabled="busy || !status"
        @click="emit('action', 'reload')"
        ><icon-lucide-rotate-cw class="size-3.5"
      /></IconButton>
    </div>
    <form novalidate :class="ui.address()" @submit.prevent="emit('navigate')">
      <BrowserPreviewHistory
        :disabled="busy"
        :prepare="prepare"
        @navigate="emit('suggestion', $event)"
      />
      <AppInput
        ref="addressField"
        :id="inputId"
        v-model="displayedAddress"
        aria-label="Web address"
        placeholder="Search or enter an address"
        autocapitalize="off"
        spellcheck="false"
        :class="ui.input()"
        :disabled="busy"
        @focus="selectAddress"
        @blur="addressFocused = false"
      />
      <div :class="ui.addressActions()">
        <IconButton
          v-if="status?.url.startsWith('file:')"
          label="Open Folder"
          size="sm"
          :disabled="busy || status.loading"
          @click="emit('external', true)"
          ><icon-lucide-folder-open class="size-3.5"
        /></IconButton>
        <IconButton
          :label="`Viewport: ${device.label}. Switch to ${nextDevice.label}`"
          :class="ui.viewport()"
          :disabled="busy"
          @click="emit('cycle')"
        >
          <icon-lucide-monitor v-if="device.value === 'desktop'" class="size-3.5" />
          <icon-lucide-smartphone v-else-if="device.value === 'phone'" class="size-3.5" />
          <icon-lucide-tablet v-else class="size-3.5" />
        </IconButton>
        <IconButton
          v-if="status && !attached"
          label="Close this page"
          :class="ui.closePage()"
          :disabled="busy"
          @click="emit('clearPage')"
          ><icon-lucide-x class="size-3.5"
        /></IconButton>
      </div>
    </form>
    <div :class="ui.toolbarActions()">
      <IconButton
        :label="selected ? 'Import the selection as nodes (Enter)' : 'Import editable page'"
        :class="ui.importButton()"
        size="sm"
        :disabled="
          busy ||
          !status ||
          status.loading ||
          status.navigationFailed ||
          readOnly ||
          !!status.documentRelative
        "
        @click="emit('import')"
        ><icon-lucide-code-xml :class="ui.importGlyph()" /><span :class="ui.importLabel()"
          >Import</span
        ></IconButton
      >
      <BrowserPreviewCapture
        :selected="!!selected"
        :prepare="prepare"
        :disabled="
          busy || !status?.captureAvailable || status.loading || status.navigationFailed || readOnly
        "
        @capture="emit('capture', $event)"
      />
      <span aria-hidden="true" :class="ui.separator()" />
      <IconButton
        v-if="!compact"
        :label="codingMode ? 'Exit Coding Mode' : 'Coding Mode'"
        :class="ui.codingButton()"
        size="sm"
        :aria-pressed="codingMode"
        :disabled="busy"
        @click="codingMode = !codingMode"
      >
        <icon-lucide-minimize-2 v-if="codingMode" class="size-4" />
        <icon-lucide-maximize-2 v-else class="size-4" />
      </IconButton>
      <IconButton
        v-if="attached || (!readOnly && status && canPlaceCanvasBrowser(status.url))"
        :label="attached ? 'Return to canvas' : 'Place browser on canvas'"
        size="sm"
        :disabled="!attached && (busy || status?.loading)"
        @click="emit('place')"
      >
        <icon-lucide-panel-right-close v-if="attached" class="size-3.5" />
        <icon-lucide-square-plus v-else class="size-3.5" />
      </IconButton>
      <BrowserPreviewMore
        :zoom="zoom"
        :fixed="device.value !== 'desktop'"
        :disabled="busy"
        :page-available="
          !!status && !status.loading && !status.navigationFailed && !status.documentRelative
        "
        :clear-available="!attached"
        :worktree-available="supportsCanvasBrowsers && !readOnly && !attached"
        :prepare="prepare"
        @zoom="emit('zoom', $event)"
        @clear="emit('clear')"
        @worktree="emit('worktree')"
        @external="emit('external')"
      />
      <IconButton label="Close browser preview" size="sm" @click="emit('close')"
        ><icon-lucide-panel-right class="size-3.5"
      /></IconButton>
    </div>
  </div>
</template>
