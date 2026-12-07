import { useFileDialog } from '@vueuse/core'
import { computed, onBeforeUnmount, type Ref } from 'vue'

import type { Editor } from '@open-pencil/core'

import { isAttachableImageFile } from '@/app/ai/attachment/image/prepare'
import {
  MAX_REFERENCED_NODES,
  resolveReferencedNodes,
  type ReferencedNode
} from '@/app/ai/chat/context'
import { createChatDraft, type ChatDraft } from '@/app/ai/chat/draft'
import { referenceLink } from '@/app/ai/chat/references/link'
import { mentionedNodes } from '@/app/ai/chat/references/nodes'
import type { ChatSubmission } from '@/app/ai/chat/submission/types'

interface AttachmentDraftOptions {
  draft?: ChatDraft
  editor: Editor
  selectedIds: Ref<Set<string>>
  reportError: (message: string) => void
}

function useDraftFilePicker(draft: ChatDraft, reportError: AttachmentDraftOptions['reportError']) {
  const dialog = useFileDialog({ multiple: true, reset: true })
  async function addFiles(files: File[]): Promise<void> {
    try {
      await draft.addFiles(files, reportError)
    } finally {
      dialog.reset()
    }
  }
  dialog.onChange((files) => {
    if (files) void addFiles([...files])
  })
  onBeforeUnmount(dialog.reset)
  return { dialog, addFiles }
}

function selectionLinks(nodes: readonly ReferencedNode[]): string {
  return nodes
    .map((node) => referenceLink({ kind: 'node', id: node.id, label: node.name || node.type }))
    .join(' ')
}

export function useAttachmentDrafts(options: AttachmentDraftOptions) {
  const { draft = createChatDraft() } = options
  const { dialog, addFiles } = useDraftFilePicker(draft, options.reportError)
  const selectedNodes = computed(() => {
    // The label can change while the selected IDs stay the same.
    void options.editor.state.sceneVersion
    return resolveReferencedNodes(options.editor.graph, [...options.selectedIds.value])
  })

  function takeSubmission(text: string): ChatSubmission {
    dialog.reset()
    const mentioned = mentionedNodes(options.editor.graph, text)
    const mentionedIds = new Set(mentioned.map((node) => node.id))
    const selected = selectedNodes.value
      .filter((node) => !mentionedIds.has(node.id))
      .slice(0, MAX_REFERENCED_NODES - mentioned.length)
    const links = selectionLinks(selected)
    const message = text && links ? `${text}\n\n${links}` : text || links
    const attachments = draft.take()
    return {
      modelText: message,
      displayText: message,
      draftText: text,
      ...attachments,
      imageSelection: attachments.images.length
        ? {
            pageId: options.editor.state.currentPageId,
            nodeIds: [...options.selectedIds.value]
          }
        : undefined,
      nodes: [...mentioned, ...selected]
    }
  }
  function handlePaste(event: ClipboardEvent): void {
    const files = [...(event.clipboardData?.files ?? [])].filter(isAttachableImageFile)
    if (files.length === 0) return
    event.preventDefault()
    void addFiles(files)
  }
  return {
    images: draft.images,
    textFiles: draft.textFiles,
    preparing: draft.preparing,
    selectedNodes,
    canMentionSelection: computed(() => selectedNodes.value.length > 0),
    selectionMentions: () => selectionLinks(selectedNodes.value),
    openImageDialog: dialog.open,
    addFiles,
    removeImage: (index: number) => {
      draft.removeImage(index)
      dialog.reset()
    },
    removeTextFile: draft.removeTextFile,
    handlePaste,
    takeSubmission,
    restoreSubmission: draft.restore
  }
}
