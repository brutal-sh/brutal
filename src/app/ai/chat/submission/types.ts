import type { Chat } from '@ai-sdk/vue'
import type { UIMessage } from 'ai'
import type { Ref } from 'vue'

import type { ImageAnalysisSelection, ImageAttachmentDraft } from '@/app/ai/attachment/image/types'
import type { TextAttachmentDraft } from '@/app/ai/attachment/text/types'
import type { ReferencedNode } from '@/app/ai/chat/context'
import type { SubmissionErrorOptions } from '@/app/ai/chat/submission/errors'
import type { useUndoRecords } from '@/app/ai/reply/undo'
import type { EditorStore } from '@/app/editor/active-store'

export interface ChatSubmission {
  modelText: string
  displayText: string
  /** User-entered text before adding automatic selection references. */
  draftText?: string
  images: ImageAttachmentDraft[]
  /** Visual comparison target when the user submitted this message. */
  imageSelection?: ImageAnalysisSelection
  files?: TextAttachmentDraft[]
  nodes: ReferencedNode[]
}

/** The part of the AI SDK Chat that submissions drive. */
export type ChatInstance = Pick<
  Chat<UIMessage>,
  'messages' | 'sendMessage' | 'stop' | 'regenerate' | 'status'
>

export interface SubmissionOptions extends SubmissionErrorOptions {
  chat: Ref<ChatInstance | null>
  ensureChat: (unansweredId?: string) => Promise<ChatInstance | null>
  flush?: () => Promise<void>
  clearFailure: () => void
  getEditor: () => EditorStore
}

export type SubmissionUndo = ReturnType<typeof useUndoRecords>
