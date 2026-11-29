import { useFileDialog } from '@vueuse/core'
import { computed, onBeforeUnmount, type Ref } from 'vue'

import type { Editor } from '@open-pencil/core'

import { isAttachableImageFile } from '@/app/ai/attachment/image/prepare'
import {
  MAX_REFERENCED_NODES,
  resolveReferencedNodes,
  type ReferencedNode
} from '@/app/ai/chat/context'
import { referenceLink } from '@/app/ai/chat/references/link'
import { mentionedNodes } from '@/app/ai/chat/references/nodes'
import type { ChatSubmission } from '@/app/ai/chat/submission/types'
import { createAttachmentDrafts } from '@/components/chat/input/attachment-drafts'

interface AttachmentDraftOptions {
  editor: Editor
  selectedIds: Ref<Set<string>>
  reportError: (message: string) => void
}

function useDraftFilePicker(drafts: ReturnType<typeof createAttachmentDrafts>) {
  const dialog = useFileDialog({ multiple: true, reset: true })
  async function addFiles(files: File[]): Promise<void> {
    try {
      await drafts.addFiles(files)
    } finally {
      dialog.reset()
    }
  }
  dialog.onChange((files) => {
    if (files) void addFiles([...files])
  })
  onBeforeUnmount(() => {
    drafts.clear()
    dialog.reset()
  })
  return { dialog, addFiles }
}

function selectionLinks(nodes: readonly ReferencedNode[]): string {
  return nodes
    .map((node) => referenceLink({ kind: 'node', id: node.id, label: node.name || node.type }))
    .join(' ')
}

export function useAttachmentDrafts(options: AttachmentDraftOptions) {
  const drafts = createAttachmentDrafts(options.reportError)
  const { dialog, addFiles } = useDraftFilePicker(drafts)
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
    const message = links ? `${text}\n\n${links}` : text
    return {
      modelText: message,
      displayText: message,
      ...drafts.take(),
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
    images: drafts.images,
    textFiles: drafts.textFiles,
    preparing: drafts.preparing,
    selectedNodes,
    canMentionSelection: computed(() => selectedNodes.value.length > 0),
    selectionMentions: () => selectionLinks(selectedNodes.value),
    openImageDialog: dialog.open,
    addFiles,
    removeImage: (index: number) => {
      drafts.removeImage(index)
      dialog.reset()
    },
    removeTextFile: drafts.removeTextFile,
    handlePaste,
    takeSubmission,
    restoreSubmission: drafts.restore
  }
}
