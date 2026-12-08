import { computedAsync } from '@vueuse/core'
import type { Ref } from 'vue'

import { chatDocumentId } from '@/app/ai/chat/history/document'
import type { ConversationMeta } from '@/app/ai/chat/history/types'
import { hashNativeSource } from '@/app/document/io/source/native'
import { recentFiles } from '@/app/recent-files/store'
import { getTabsSnapshot, switchTab } from '@/app/tabs'

import type { ChatReference, HistoryReferenceKind } from './link'

interface DocumentTarget {
  identity: string
  name: string
  canOpen: boolean
}

export function createHistoryReferences(conversations: Readonly<Ref<ConversationMeta[]>>) {
  const documents = computedAsync(async () => {
    const targets = new Map<string, DocumentTarget>()
    for (const chat of [...conversations.value].reverse())
      targets.set(chat.documentId, {
        identity: chat.documentId,
        name: chat.documentName,
        canOpen: false
      })
    for (const recent of recentFiles.value) {
      if (recent.kind !== 'local') continue
      const identity = `file:${recent.path}`
      targets.set(identity, { identity, name: recent.name, canOpen: true })
    }
    for (const tab of getTabsSnapshot()) {
      if (tab.kind !== 'document') continue
      const identity = chatDocumentId(tab.store)
      targets.set(identity, { identity, name: tab.store.state.documentName, canOpen: true })
    }
    const ids = await Promise.all(
      [...targets.values()].map(async (target) => {
        const id = await hashNativeSource(new TextEncoder().encode(target.identity))
        return [id, target] as const
      })
    )
    return new Map(ids)
  }, new Map<string, DocumentTarget>())

  function lookupChat(id: string) {
    return conversations.value.find((chat) => chat.id === id)
  }

  function name(reference: ChatReference): string | undefined {
    if (reference.kind === 'chat') {
      const chat = lookupChat(reference.id)
      return chat ? chat.title || reference.label : undefined
    }
    if (reference.kind === 'document') {
      const document = documents.value.get(reference.id)
      return document?.canOpen ? document.name || reference.label : undefined
    }
    return undefined
  }

  function forCopy(
    id: string,
    kind: HistoryReferenceKind,
    fallbackTitle: string
  ): ChatReference | null {
    const chat = lookupChat(id)
    if (!chat) return null
    if (kind === 'chat') return { kind, id, label: chat.title || fallbackTitle }
    for (const [targetId, document] of documents.value) {
      if (document.identity === chat.documentId) return { kind, id: targetId, label: document.name }
    }
    return null
  }

  async function openDocument(id: string): Promise<boolean> {
    const target = documents.value.get(id)
    if (!target?.canOpen) return false
    const findTab = () =>
      getTabsSnapshot().find(
        (tab) => tab.kind === 'document' && chatDocumentId(tab.store) === target.identity
      )
    const open = findTab()
    if (open) return switchTab(open.id)

    const local = recentFiles.value.find(
      (file) => file.kind === 'local' && `file:${file.path}` === target.identity
    )
    if (!local) return false
    const { openRecentDocument } = await import('@/app/recent-files/workspace')
    await openRecentDocument(local)
    return findTab() !== undefined
  }

  return { name, forCopy, openDocument }
}
