<script setup lang="ts">
import { useEventBus, useEventListener } from '@vueuse/core'
import { DialogDescription, DialogTitle, VisuallyHidden } from 'reka-ui'
import { computed, nextTick } from 'vue'
import Search from '~icons/lucide/search'
import X from '~icons/lucide/x'

import { shortcutPlatform } from '@open-pencil/vue/editor/commands'
import { useCommandMessages, useCommonMessages } from '@open-pencil/vue/i18n'
import {
  CommandPaletteRoot,
  type CommandPaletteItem
} from '@open-pencil/vue/primitives/CommandPalette'

import { presentBrowsers, selectedBrowserLayers } from '@/app/browser-preview/canvas/presentation'
import { useEditorStore } from '@/app/editor/active-store'
import { usePagePaletteGroup } from '@/app/editor/pages/palette'
import { shortcutCode } from '@/app/shell/keyboard/layout'
import { useAppMenu } from '@/app/shell/menu/app-menu'
import { designCheckFocusRequested } from '@/components/design-check/focus'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppDialogRoot from '@/components/ui/dialog/AppDialogRoot.vue'
import { IS_BROWSER } from '@/constants'

import { useCommandPaletteUI } from './ui'

const { commandGroups } = useAppMenu()
const pageGroup = usePagePaletteGroup()
const store = useEditorStore()
const groups = computed(() => {
  const pages = pageGroup.value ? [pageGroup.value] : []
  const browsers = selectedBrowserLayers(store)
  const presentation = browsers.length
    ? [
        {
          id: 'browser-presentation',
          items: [{ id: 'present-browsers', label: 'Present browsers' }]
        }
      ]
    : []
  return [...pages, ...presentation, ...commandGroups.value]
})
const commands = useCommandMessages()
const common = useCommonMessages()
const paletteUI = useCommandPaletteUI()
const labels = computed(() => ({
  searchPlaceholder: commands.value.paletteSearchPlaceholder,
  searchLabel: commands.value.paletteSearchAriaLabel,
  paletteLabel: commands.value.paletteAriaLabel,
  empty: commands.value.paletteNoCommands,
  back: commands.value.paletteBack
}))
const open = defineModel<boolean>('open', { default: false })
const designCheckFocus = useEventBus(designCheckFocusRequested)
let focusDesignChecksOnClose = false
let presentBrowsersOnClose = false

function close() {
  open.value = false
}

function select(item: CommandPaletteItem) {
  focusDesignChecksOnClose = item.id === 'inspector-lint'
  presentBrowsersOnClose = item.id === 'present-browsers'
  close()
}

function restoreFocus(event: Event) {
  if (presentBrowsersOnClose) {
    presentBrowsersOnClose = false
    event.preventDefault()
    void nextTick(() => presentBrowsers(store))
    return
  }
  if (!focusDesignChecksOnClose) return
  focusDesignChecksOnClose = false
  event.preventDefault()
  void nextTick(() => designCheckFocus.emit())
}

if (IS_BROWSER) {
  const isMac = shortcutPlatform() === 'mac'
  useEventListener(window, 'keydown', (event) => {
    const hasPlatformModifier = isMac
      ? event.metaKey && !event.ctrlKey
      : event.ctrlKey && !event.metaKey
    if (!hasPlatformModifier || event.altKey || event.shiftKey || shortcutCode(event) !== 'KeyK')
      return
    event.preventDefault()
    open.value = true
  })
}
</script>

<template>
  <AppDialogRoot
    v-model:open="open"
    size="md"
    :ui="{
      content: 'top-[14%] w-[min(560px,calc(100%-32px))] translate-y-0 rounded-[14px] p-0',
      overlay: 'bg-black/40'
    }"
    @escape-key-down="close"
    @close-auto-focus="restoreFocus"
  >
    <VisuallyHidden>
      <DialogTitle>{{ commands.paletteAriaLabel }}</DialogTitle>
      <DialogDescription>{{ commands.paletteDescription }}</DialogDescription>
    </VisuallyHidden>
    <CommandPaletteRoot :groups="groups" :labels="labels" :ui="paletteUI" @select="select">
      <template #search-leading>
        <Search class="size-4 shrink-0 text-muted" />
      </template>
      <template #search-trailing>
        <IconButton class="ml-2" size="md" :label="common.close" @click="close">
          <X class="size-5" />
        </IconButton>
      </template>
      <template #empty>
        <p class="px-4 py-8 text-center text-xs text-muted">
          {{ commands.paletteNoCommands }}
        </p>
      </template>
      <template #item-icon="{ item }">
        <component :is="item.icon" v-if="item.icon" class="size-4" />
      </template>
    </CommandPaletteRoot>
  </AppDialogRoot>
</template>
