<script setup lang="ts">
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger
} from 'reka-ui'
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import { useAIMessages } from '@open-pencil/vue/i18n'

import type { HistoryReferenceKind } from '@/app/ai/chat/references/link'
import { menuItem, useMenuUI } from '@/components/ui/menu/menu'
import MenuScrollArea from '@/components/ui/menu/MenuScrollArea.vue'
import Tip from '@/components/ui/overlay/Tip.vue'
import iconButtonTheme from '@/theme/button/icon-button'
import historyTheme from '@/theme/chat/history'

const chatHistoryTheme = tv(historyTheme)

const { conversations, selectedId, copyableIds, disabled, inline } = defineProps<{
  conversations: { id: string; title: string; documentName: string; available: boolean }[]
  selectedId?: string
  copyableIds?: ReadonlySet<string>
  disabled?: boolean
  inline?: boolean
}>()
const emit = defineEmits<{
  select: [id: string]
  copyReference: [id: string, kind: HistoryReferenceKind]
}>()
const ai = useAIMessages()
const styles = computed(() => chatHistoryTheme({ inline }))
const actionsClass = tv(iconButtonTheme)({ size: 'sm' })
const menu = useMenuUI()
const item = menuItem({ justify: 'start' })
const all = defineModel<boolean>('all', { default: false })
const query = defineModel<string>('query', { default: '' })
const results = computed(() => {
  const search = query.value.trim().toLocaleLowerCase()
  return conversations.filter(
    (chat) =>
      (all.value || chat.available) &&
      `${chat.title} ${chat.documentName}`.toLocaleLowerCase().includes(search)
  )
})
</script>

<template>
  <div :class="styles.browser()">
    <input
      v-model="query"
      :aria-label="ai.searchChats"
      :placeholder="ai.searchChats"
      :class="styles.input()"
    />
    <div :class="styles.scope()" role="group" :aria-label="ai.chatScope">
      <button
        :class="styles.scopeButton()"
        :data-active="!all"
        :aria-pressed="!all"
        @click="all = false"
      >
        {{ ai.thisDocument }}
      </button>
      <button
        :class="styles.scopeButton()"
        :data-active="all"
        :aria-pressed="all"
        @click="all = true"
      >
        {{ ai.allDocuments }}
      </button>
    </div>
    <div :class="styles.list()">
      <div v-for="chat in results" :key="chat.id" :class="styles.entry()">
        <button
          type="button"
          :class="styles.row()"
          :data-selected="chat.id === selectedId"
          :aria-current="chat.id === selectedId ? 'true' : undefined"
          :disabled="disabled"
          @click="emit('select', chat.id)"
        >
          <span :class="styles.title()">
            <span :class="styles.label()">{{ chat.title || ai.newChat }}</span>
            <span v-if="all" :class="styles.detail()">{{ chat.documentName }}</span>
          </span>
          <icon-lucide-check v-if="chat.id === selectedId" :class="styles.icon()" />
        </button>
        <DropdownMenuRoot v-if="copyableIds?.has(chat.id)" :modal="false">
          <Tip :label="ai.chatHistoryRowActions({ title: chat.title || ai.newChat })">
            <DropdownMenuTrigger
              :aria-label="ai.chatHistoryRowActions({ title: chat.title || ai.newChat })"
              :class="actionsClass"
              :disabled="disabled"
            >
              <icon-lucide-ellipsis :class="styles.icon()" aria-hidden="true" />
            </DropdownMenuTrigger>
          </Tip>
          <DropdownMenuPortal>
            <DropdownMenuContent align="end" :side-offset="6" :class="menu.content">
              <MenuScrollArea>
                <DropdownMenuItem :class="item" @select="emit('copyReference', chat.id, 'chat')">
                  <icon-lucide-message-square :class="menu.icon" aria-hidden="true" />
                  {{ ai.copyChatReference }}
                </DropdownMenuItem>
                <DropdownMenuItem
                  :class="item"
                  @select="emit('copyReference', chat.id, 'document')"
                >
                  <icon-lucide-file-text :class="menu.icon" aria-hidden="true" />
                  {{ ai.copyDocumentReference }}
                </DropdownMenuItem>
              </MenuScrollArea>
            </DropdownMenuContent>
          </DropdownMenuPortal>
        </DropdownMenuRoot>
      </div>
      <p v-if="!disabled && !results.length" :class="styles.empty()">{{ ai.noChatsFound }}</p>
    </div>
  </div>
</template>
