<script setup lang="ts">
import { useI18n } from '@open-pencil/vue/i18n'

import { resolvedAppTheme } from '@/app/shell/theme'
import BrandMark from '@/components/brand/BrandMark.vue'
import AppButton from '@/components/ui/button/AppButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'

/**
 * Restores editor controls from the window header or offers reset and exit in Preview.
 */
const { documentName, mode, shortcut } = defineProps<{
  documentName: string
  mode: 'collapsed' | 'preview'
  /** The shortcut of the way back: Toggle UI, or leaving preview. */
  shortcut: string
}>()
const emit = defineEmits<{ showUi: []; reset: []; leave: [] }>()
const { editor } = useI18n()
</script>

<template>
  <div
    class="flex items-center border bg-panel"
    :class="
      mode === 'preview'
        ? 'absolute top-7 left-7 z-10 gap-2 rounded-lg border-border px-2 py-1 shadow-sm'
        : 'size-[42px] justify-center rounded-full border-island-border'
    "
    :data-mode="mode"
  >
    <IconButton
      v-if="mode === 'collapsed'"
      :label="editor.showUI({ shortcut })"
      data-test-id="editor-show-ui"
      @click="emit('showUi')"
    >
      <icon-lucide-sidebar class="size-3.5" />
    </IconButton>
    <template v-else>
      <BrandMark variant="app-icon" :appearance="resolvedAppTheme" class="size-6" />
      <span data-test-id="editor-document-name" class="text-xs text-surface">{{
        documentName
      }}</span>
      <span
        class="ml-1 flex h-5 items-center gap-1 rounded bg-accent/15 px-1.5 text-[10px] font-medium text-primary"
      >
        <icon-lucide-play class="size-3" />
        {{ editor.previewing }}
      </span>
      <AppButton size="xs" variant="soft" data-property="preview-reset" @click="emit('reset')">
        <icon-lucide-rotate-ccw class="size-3" />
        {{ editor.resetPreview }}
      </AppButton>
      <IconButton
        :label="editor.leavePreview({ shortcut })"
        data-property="preview-leave"
        @click="emit('leave')"
      >
        <icon-lucide-x class="size-3.5" />
      </IconButton>
    </template>
  </div>
</template>
