<script setup lang="ts">
import { useClipboard } from '@vueuse/core'
import { ToolbarButton, ToolbarRoot } from 'reka-ui'
import { tv } from 'tailwind-variants'
import { computed, nextTick, ref, useId, watch } from 'vue'
import IconOpacity from '~icons/lucide/blend'
import IconShadow from '~icons/lucide/layers'
import IconPosition from '~icons/lucide/locate'
import IconFill from '~icons/lucide/paint-bucket'
import IconRadius from '~icons/lucide/radius'
import IconLayout from '~icons/lucide/scan'
import IconBorder from '~icons/lucide/square'
import IconTypography from '~icons/lucide/type'

import { usePanelMessages } from '@open-pencil/vue/i18n'

import {
  browserSelectionCSS,
  browserSelectionSpacing,
  browserSelectionStyles
} from '@/app/browser-preview/picker/styles'
import { useActionToast } from '@/app/shell/toast/action'
import { writeTauriClipboardText } from '@/app/tauri/clipboard'
import AppButton from '@/components/ui/button/AppButton.vue'
import Tip from '@/components/ui/overlay/Tip.vue'
import theme from '@/theme/browser-picker'

import { useBrowserPicker } from './use'

const { canAttach } = defineProps<{ canAttach: boolean }>()
const emit = defineEmits<{ attach: [] }>()
const picker = useBrowserPicker()
const messages = usePanelMessages()
const pick = computed(() => picker.state.value?.pick)
const groups = computed(() => (pick.value ? browserSelectionStyles(pick.value) : []))
const spacing = computed(() => (pick.value ? browserSelectionSpacing(pick.value.styles) : []))
const spacingOpen = ref(false)
const spacingId = useId()
const spacingTriggerId = useId()
async function enterSpacing() {
  spacingOpen.value = true
  await nextTick()
  document
    .getElementById(spacingId)
    ?.querySelector<HTMLButtonElement>('[data-spacing-edge]')
    ?.focus({ preventScroll: true })
}
function focusSpacing() {
  const trigger = document.getElementById(spacingTriggerId)
  trigger?.focus({ preventScroll: true })
  return !!trigger
}
function closeSpacing() {
  spacingOpen.value = false
  focusSpacing()
}
defineExpose({ focusSpacing })
function toggleSpacing(event: MouseEvent) {
  if (spacingOpen.value) closeSpacing()
  else if (event.detail === 0) void enterSpacing()
  else {
    spacingOpen.value = true
    if (event.currentTarget instanceof HTMLButtonElement)
      event.currentTarget.focus({ preventScroll: true })
  }
}
watch(
  () => spacing.value.length > 0,
  (available) => {
    if (!available) spacingOpen.value = false
  }
)
const icons = {
  layout: IconLayout,
  position: IconPosition,
  fill: IconFill,
  border: IconBorder,
  radius: IconRadius,
  typography: IconTypography,
  opacity: IconOpacity,
  shadow: IconShadow
}
const { copy } = useClipboard({ legacy: true })
const { showActionToast } = useActionToast()
const ui = tv(theme)()
async function copyValue(value: string, label: string) {
  try {
    if (!(await writeTauriClipboardText(value))) await copy(value)
    showActionToast(`${label} copied`)
  } catch {
    picker.error.value = 'The selected element information could not be copied. Try again.'
  }
}
</script>

<template>
  <section v-if="pick" aria-label="Selected element styles" :class="ui.selection()">
    <div role="toolbar" aria-label="Style actions" :class="ui.styles()">
      <AppButton
        v-if="spacing.length"
        :id="spacingTriggerId"
        :class="ui.value()"
        :aria-expanded="spacingOpen"
        :aria-controls="spacingId"
        @click="toggleSpacing"
        @keydown.down.prevent="enterSpacing"
        >Spacing</AppButton
      >
      <AppButton
        :class="ui.value()"
        :disabled="!canAttach || picker.pending.value"
        @click="emit('attach')"
        >Add to chat</AppButton
      >
      <Tip as-child :label="messages.copyAllStyles"
        ><AppButton
          :class="ui.value()"
          :aria-label="messages.copyAllStyles"
          @click="copyValue(browserSelectionCSS(pick), 'Styles')"
          >Style</AppButton
        ></Tip
      >
      <Tip as-child :label="pick.classes ? messages.copyClass : messages.noClassOnElement"
        ><AppButton
          :class="ui.value()"
          aria-label="Copy class"
          :disabled="!pick.classes"
          @click="copyValue(pick.classes, 'Class')"
          >Class</AppButton
        ></Tip
      >
      <div v-for="group in groups" :key="group.id" :class="ui.group()">
        <Tip as-child :label="`Copy ${group.label}`"
          ><AppButton
            :class="ui.value()"
            :aria-label="`Copy ${group.label}`"
            @click="copyValue(group.values.map((value) => value.text).join(' '), group.label)"
            ><component :is="icons[group.id]" :class="ui.icon()" /></AppButton
        ></Tip>
        <template v-for="(value, index) in group.values" :key="value.label">
          <span v-if="group.id === 'layout' && index === 1" :class="ui.muted()">×</span>
          <Tip as-child :label="`Copy ${value.label}`"
            ><AppButton
              :class="ui.value()"
              :aria-label="`Copy ${value.label}`"
              @click="copyValue(value.text, value.label)"
              >{{ group.id === 'position' ? value.label : '' }}{{ value.display }}</AppButton
            ></Tip
          >
        </template>
      </div>
    </div>
    <ToolbarRoot
      v-show="spacingOpen"
      :id="spacingId"
      aria-label="Spacing values"
      :class="ui.spacing()"
      @keydown.esc.stop.prevent="closeSpacing"
    >
      <div
        v-for="group in spacing"
        :key="group.label"
        role="group"
        :aria-label="group.label"
        :class="ui.spacingGroup()"
      >
        <Tip v-if="group.shorthand" as-child :label="`Copy ${group.label.toLowerCase()}`">
          <ToolbarButton as-child>
            <AppButton
              :class="ui.spacingLabel()"
              :aria-label="`Copy ${group.label.toLowerCase()}`"
              @click="copyValue(group.shorthand, group.label)"
              >{{ group.label }}</AppButton
            >
          </ToolbarButton>
        </Tip>
        <span v-else :class="ui.spacingLabel()">{{ group.label }}</span>
        <div :class="ui.spacingValues()">
          <ToolbarButton v-for="value in group.values" :key="value.label" as-child>
            <AppButton
              data-spacing-edge
              :class="ui.spacingValue()"
              :aria-label="`Copy ${value.label}, ${value.text}`"
              @click="copyValue(value.text, value.label)"
              >{{ value.side }} {{ value.display }}</AppButton
            >
          </ToolbarButton>
        </div>
      </div>
    </ToolbarRoot>
  </section>
</template>
