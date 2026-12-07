<script setup lang="ts">
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from 'reka-ui'
import { computed } from 'vue'

import { usePageMessages, usePanelMessages } from '@open-pencil/vue/i18n'
import { isPageDivider, usePageList } from '@open-pencil/vue/primitives/PageList'

import { useMenuUI } from '@/components/ui/menu/menu'
import MenuScrollArea from '@/components/ui/menu/MenuScrollArea.vue'

const { editor, pages, currentPageId, switchPage, addPage } = usePageList()
const pageText = usePageMessages()
const panels = usePanelMessages()
const styles = useMenuUI({ content: 'min-w-40 max-w-64', item: 'min-w-0' })
const availablePages = computed(() => pages.value.filter((page) => !isPageDivider(page)))
const currentName = computed(
  () => availablePages.value.find((page) => page.id === currentPageId.value)?.name
)
</script>

<template>
  <DropdownMenuRoot>
    <DropdownMenuTrigger as-child>
      <button
        type="button"
        :aria-label="currentName ? `${pageText.pages} · ${currentName}` : pageText.pages"
        class="flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-1.5 text-xs text-muted hover:bg-hover focus-visible:outline-panel-focus"
      >
        <icon-lucide-files aria-hidden="true" class="size-4 shrink-0" />
        <span v-if="currentName" class="hidden max-w-24 truncate @min-[680px]/canvas:inline">
          {{ currentName }}
        </span>
        <icon-lucide-chevron-down aria-hidden="true" class="size-3 shrink-0" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent side="top" :side-offset="6" align="start" :class="styles.content">
        <MenuScrollArea>
          <DropdownMenuItem
            v-for="page in availablePages"
            :key="page.id"
            :aria-current="page.id === currentPageId ? 'page' : undefined"
            :class="styles.item"
            @select="switchPage(page.id)"
          >
            <icon-lucide-check
              :class="page.id === currentPageId ? 'size-3 shrink-0' : 'invisible size-3 shrink-0'"
              aria-hidden="true"
            />
            <span class="truncate">{{ page.name }}</span>
          </DropdownMenuItem>
        </MenuScrollArea>
        <template v-if="!editor.state.readOnly">
          <DropdownMenuSeparator :class="styles.separator" />
          <DropdownMenuItem :class="styles.item" @select="addPage()">
            <icon-lucide-plus class="size-3 shrink-0" aria-hidden="true" />
            {{ panels.addPage }}
          </DropdownMenuItem>
        </template>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>
