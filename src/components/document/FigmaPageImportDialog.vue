<script setup lang="ts">
import { onScopeDispose } from 'vue'

import { useI18n } from '@open-pencil/vue/i18n'

import { answerFigmaPage, figmaPagePrompt } from '@/app/shell/menu/figma-page-prompt'
import AppButton from '@/components/ui/button/AppButton.vue'
import { AppDialog } from '@/components/ui/dialog'
import { useHeldContent } from '@/components/ui/overlay/held'

const { common, files } = useI18n()
const shownPrompt = useHeldContent(figmaPagePrompt)
onScopeDispose(() => answerFigmaPage(null))
</script>

<template>
  <AppDialog
    :open="figmaPagePrompt !== null"
    size="sm"
    :heading="files.figmaPageImportTitle"
    :description="files.figmaPageImportDescription({ name: shownPrompt?.fileName ?? '' })"
    :close-label="common.close"
    @update:open="(open) => !open && answerFigmaPage(null)"
  >
    <ul class="space-y-1">
      <li v-for="(page, index) in shownPrompt?.pages" :key="page.id">
        <AppButton
          class="w-full justify-start"
          size="md"
          :disabled="page.empty"
          @click="answerFigmaPage(page.id)"
        >
          <span class="truncate text-left">
            {{ page.name.trim() || files.figmaPageImportUnnamed({ number: index + 1 }) }}
          </span>
        </AppButton>
      </li>
    </ul>
    <template #footer>
      <AppButton variant="outline" @click="answerFigmaPage(null)">{{ common.cancel }}</AppButton>
    </template>
  </AppDialog>
</template>
