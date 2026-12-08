<script setup lang="ts">
import { computed, inject } from 'vue'

import { referenceComponents } from '@/app/ai/chat/references/link'
import { openChatWebLinkKey } from '@/app/browser-preview/context'
import { markdownRenderKey, type MarkdownSurface } from '@/app/shell/markdown/state'
import ChatReferenceLink from '@/components/chat/reference/ChatReferenceLink.vue'
import MarkdownContent from '@/components/markdown/MarkdownContent.vue'

const {
  content,
  mode = 'static',
  surface = 'message'
} = defineProps<{
  content: string
  mode?: 'static' | 'streaming'
  surface?: MarkdownSurface
}>()

const renderKey = computed(() => markdownRenderKey({ mode, surface }))
// References to layers, pages, and skills render as chips; other links stay links.
const rendered = computed(() => referenceComponents(content))
const components = { 'chat-reference': ChatReferenceLink }
const openWebLink = inject(openChatWebLinkKey, undefined)

function chooseLinkDestination(event: MouseEvent) {
  if (
    !openWebLink ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey ||
    !(event.target instanceof Element)
  )
    return
  const link = event.target.closest('a[data-stream-markdown="link"]')
  if (!(link instanceof HTMLAnchorElement) || link.dataset.streamMarkdownLoading) return
  const address = link.getAttribute('href')
  if (!address || !/^https?:\/\//i.test(address) || !openWebLink(address, link)) return
  event.preventDefault()
  event.stopPropagation()
}
</script>

<template>
  <MarkdownContent
    :key="renderKey"
    data-slot="chat-markdown"
    :content="rendered"
    :components="components"
    :mode="mode"
    density="compact"
    highlight-code
    @click.capture="chooseLinkDestination"
  />
</template>
