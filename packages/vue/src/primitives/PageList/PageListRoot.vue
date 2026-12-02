<script setup lang="ts">
import { computed } from 'vue'

import { isPageDivider, PAGE_DIVIDER_PATTERN } from '#vue/primitives/PageList/divider'
import { usePageListRows } from '#vue/primitives/PageList/pages'
import { usePageList } from '#vue/primitives/PageList/usePageList'

const { dividerPattern: customDividerPattern, stableRows } = defineProps<{
  dividerPattern?: RegExp
  /** Update the slot's pages array only when page identity, order, name, or emptiness changes. */
  stableRows?: boolean
}>()

const emit = defineEmits<{
  add: []
  switch: [pageId: string]
  rename: [pageId: string, name: string]
  duplicate: [pageId: string, duplicatePageId: string]
  delete: [pageId: string]
  move: [pageId: string, index: number]
}>()

const {
  editor,
  pages,
  currentPageId,
  switchPage,
  addPage,
  renamePage,
  duplicatePage,
  deletePage,
  movePage
} = usePageList()

const stablePages = usePageListRows(editor)
const dividerPattern = computed(() => customDividerPattern ?? PAGE_DIVIDER_PATTERN)

function isDivider(page: { name: string; childIds: string[] }) {
  return isPageDivider(page, dividerPattern.value)
}

function handleAdd() {
  addPage()
  emit('add')
}

function handleSwitch(pageId: string) {
  switchPage(pageId)
  emit('switch', pageId)
}

function handleRename(pageId: string, name: string) {
  renamePage(pageId, name)
  emit('rename', pageId, name)
}

async function handleDuplicate(pageId: string) {
  const duplicatePageId = await duplicatePage(pageId)
  if (duplicatePageId !== undefined) emit('duplicate', pageId, duplicatePageId)
  return duplicatePageId
}

async function handleDelete(pageId: string) {
  const deleted = await deletePage(pageId)
  if (deleted) emit('delete', pageId)
  return deleted
}

function handleMove(pageId: string, index: number) {
  movePage(pageId, index)
  emit('move', pageId, index)
}

const actions = {
  add: handleAdd,
  switch: handleSwitch,
  rename: handleRename,
  duplicate: handleDuplicate,
  delete: handleDelete,
  move: handleMove
}
</script>

<template>
  <slot
    :pages="stableRows ? stablePages : pages"
    :current-page-id="currentPageId"
    :is-divider="isDivider"
    :actions="actions"
  />
</template>
