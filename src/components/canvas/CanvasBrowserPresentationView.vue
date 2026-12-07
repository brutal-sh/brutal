<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { computed, onScopeDispose, ref, useTemplateRef, watch } from 'vue'

import { isDocumentRelativeBrowserAddress } from '@open-pencil/scene-graph/plugin-data'

import type { CanvasBrowserSession, CanvasBrowserStatus } from '@/app/browser-preview/canvas/layers'
import { PREVIEW_PRESETS, previewInputURL, type PreviewPreset } from '@/app/browser-preview/schema'
import { appPreferences } from '@/app/settings/preferences/store'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppInput from '@/components/ui/input/AppInput.vue'

const IME_PROCESSED_KEY_CODE = 229

const { name, url, session, status, placed, error } = defineProps<{
  name: string
  url: string
  session: CanvasBrowserSession
  status: CanvasBrowserStatus
  placed: boolean
  error: string
}>()
const emit = defineEmits<{ navigate: [action: 'back' | 'forward' | 'reload'] }>()
const preset = defineModel<PreviewPreset['value']>('preset', { required: true })
const device = computed(() => PREVIEW_PRESETS.find((item) => item.value === preset.value))
const local = computed(() => isDocumentRelativeBrowserAddress(url))
const location = ref(url)
const edit = ref<string | number>(url)
const input = useTemplateRef('addressInput')
const editing = ref(false)
const failure = ref('')
let reading = false
let disposed = false

async function refreshLocation() {
  if (reading || !placed || document.visibilityState !== 'visible') return
  reading = true
  try {
    const current = await session.location()
    if (!disposed && current) location.value = current
  } catch (reason) {
    if (!disposed && placed)
      console.warn('[Browser presentation] Could not read the address', reason)
  } finally {
    reading = false
  }
}

const { pause, resume } = useIntervalFn(refreshLocation, 500, { immediate: false })
watch(
  () => placed,
  (visible) => {
    if (visible) {
      void refreshLocation()
      resume()
    } else pause()
  },
  { immediate: true }
)
watch(
  () => status,
  () => void refreshLocation()
)
watch(location, (value) => {
  if (!editing.value) edit.value = value
})
onScopeDispose(() => {
  disposed = true
})

function beginAddressEdit() {
  editing.value = true
  edit.value = location.value
}

function endAddressEdit() {
  editing.value = false
  edit.value = location.value
}

function cycleDevice() {
  const index = PREVIEW_PRESETS.findIndex((item) => item.value === preset.value)
  preset.value = PREVIEW_PRESETS[(index + 1) % PREVIEW_PRESETS.length].value
}

async function submitAddress(event: KeyboardEvent) {
  // WebKit can deliver the confirming keydown after compositionend.
  if (event.isComposing || event.keyCode === IME_PROCESSED_KEY_CODE || event.repeat) return
  const address = String(edit.value).trim()
  if (local.value || !placed || !address) return
  event.preventDefault()
  event.stopPropagation()
  failure.value = ''
  try {
    const target = previewInputURL(address, appPreferences.value.browser.searchEngine)
    await session.navigate(target)
    if (disposed) return
    input.value?.blur()
    void refreshLocation()
  } catch (reason) {
    if (!disposed) failure.value = String(reason)
  }
}
</script>

<template>
  <section
    class="@container/presented-browser flex h-full flex-col"
    :aria-label="name"
    data-editor-input-surface
  >
    <header
      class="flex shrink-0 flex-col gap-1 border-b border-island-border p-2 @max-[180px]/presented-browser:p-1.5"
    >
      <p class="truncate text-xs font-medium">{{ name }}</p>
      <AppInput
        ref="addressInput"
        v-model="edit"
        :aria-label="`Address for ${name}`"
        :readonly="local"
        :disabled="!placed"
        class="w-full"
        @focus="beginAddressEdit"
        @blur="endAddressEdit"
        @enter="submitAddress"
      />
      <nav
        class="flex flex-wrap items-center gap-1 @max-[180px]/presented-browser:gap-0.5"
        :aria-label="`Controls for ${name}`"
      >
        <IconButton label="Go back" size="sm" :disabled="!placed" @click="emit('navigate', 'back')">
          <icon-lucide-arrow-left class="size-3.5" />
        </IconButton>
        <IconButton
          label="Go forward"
          size="sm"
          :disabled="!placed"
          @click="emit('navigate', 'forward')"
        >
          <icon-lucide-arrow-right class="size-3.5" />
        </IconButton>
        <IconButton
          label="Reload browser"
          size="sm"
          :disabled="!placed"
          @click="emit('navigate', 'reload')"
        >
          <icon-lucide-rotate-cw class="size-3.5" />
        </IconButton>
        <IconButton :label="`Device: ${device?.label ?? 'Desktop'}`" size="sm" @click="cycleDevice">
          <icon-lucide-monitor-smartphone class="size-3.5" />
        </IconButton>
        <IconButton label="Fill window" size="sm" @click="preset = 'desktop'">
          <icon-lucide-maximize class="size-3.5" />
        </IconButton>
      </nav>
      <p
        v-if="error || failure || status === 'failed'"
        role="status"
        class="break-words text-xs text-error"
      >
        {{ error || failure || 'Could not load this page. Try reloading.' }}
      </p>
    </header>
    <slot />
  </section>
</template>
