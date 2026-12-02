<script setup lang="ts">
import { useI18n } from '@open-pencil/vue/i18n'

import type { ImageAttachmentDraft } from '@/app/ai/attachment/image/types'
import type { TextAttachmentDraft } from '@/app/ai/attachment/text/types'
import IconButton from '@/components/ui/button/IconButton.vue'

const { images, textFiles } = defineProps<{
  images: readonly ImageAttachmentDraft[]
  textFiles: readonly TextAttachmentDraft[]
}>()
const emit = defineEmits<{
  removeImage: [index: number]
  removeTextFile: [index: number]
}>()
const { ai } = useI18n()
</script>

<template>
  <div class="flex flex-wrap gap-1.5">
    <div
      v-for="(image, index) in images"
      :key="image.previewURL"
      class="flex min-w-0 max-w-full items-center gap-2 rounded-lg border border-border bg-canvas p-1.5 shadow-xs"
    >
      <img
        :src="image.previewURL"
        :alt="image.file.name"
        width="40"
        height="40"
        class="size-10 shrink-0 rounded-md border border-border object-cover"
      />
      <span class="min-w-0 flex-1 truncate text-2xs text-surface">
        {{ image.file.name }}
      </span>
      <IconButton
        :label="ai.removeImageAttachment({ name: image.file.name })"
        size="xs"
        @click="emit('removeImage', index)"
      >
        <icon-lucide-x class="size-3" />
      </IconButton>
    </div>
    <div
      v-for="(attachment, index) in textFiles"
      :key="index"
      class="flex min-w-0 max-w-full items-center gap-2 rounded-lg border border-border bg-canvas p-1.5"
    >
      <icon-lucide-file-text class="size-4 shrink-0" />
      <span class="min-w-0 truncate text-2xs text-surface">{{ attachment.file.name }}</span>
      <IconButton
        :label="ai.removeImageAttachment({ name: attachment.file.name })"
        size="xs"
        @click="emit('removeTextFile', index)"
      >
        <icon-lucide-x class="size-3" />
      </IconButton>
    </div>
  </div>
</template>
