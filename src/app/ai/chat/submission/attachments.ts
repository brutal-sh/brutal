import type { UIMessage } from 'ai'

import { designMessageWithImageFindings } from '@/app/ai/attachment/image/analyze'
import { revokeImagePreviewURL } from '@/app/ai/attachment/image/prepare'
import {
  imageDraftPresentations,
  preparedImagePresentations
} from '@/app/ai/attachment/image/presentation'
import { snapshotNodes } from '@/app/ai/attachment/node/snapshot'
import {
  deleteMessageAttachments,
  setMessageAttachments
} from '@/app/ai/attachment/presentation/store'
import type { AttachmentPresentation } from '@/app/ai/attachment/presentation/types'
import { withTextAttachments } from '@/app/ai/attachment/text/context'
import { textPresentations } from '@/app/ai/attachment/text/presentation'
import { deleteVisibleMessageText, setVisibleMessageText } from '@/app/ai/chat/presentation'
import { browserShareMetadata } from '@/app/ai/chat/references/browser'
import { prepareSubmittedImages } from '@/app/ai/chat/submission/images'
import type { ChatInstance, ChatSubmission } from '@/app/ai/chat/submission/types'
import type { useUndoRecords } from '@/app/ai/reply/undo'
import type { EditorStore } from '@/app/editor/active-store'

interface AttachmentSendContext {
  editor: EditorStore
  signal: AbortSignal
  preview: (message: UIMessage | null) => void
  isCurrent: () => boolean
  withTurn: ReturnType<typeof useUndoRecords>['withTurn']
}

export async function sendAttachments(
  context: AttachmentSendContext,
  currentChat: ChatInstance,
  submission: ChatSubmission,
  dispatch: () => void
): Promise<void> {
  const messageId = crypto.randomUUID()
  const metadata = browserShareMetadata(submission.draftText ?? submission.displayText)
  const message: UIMessage = {
    id: messageId,
    role: 'user',
    metadata,
    parts: [{ type: 'text', text: submission.modelText }]
  }
  const attachments: AttachmentPresentation[] = [
    ...snapshotNodes(context.editor, messageId, submission.nodes),
    ...textPresentations(messageId, submission.files ?? [])
  ]
  let sent = false
  try {
    let modelText = withTextAttachments(submission.modelText, submission.files ?? [])
    setVisibleMessageText(messageId, submission.displayText)
    if (submission.images.length > 0) {
      setMessageAttachments(messageId, [
        ...attachments,
        ...imageDraftPresentations(messageId, submission.images)
      ])
      context.preview(message)
      const { prepared, findings } = await prepareSubmittedImages(
        context.editor,
        submission.modelText,
        submission.images,
        context.signal,
        submission.imageSelection
      )
      if (!context.isCurrent()) return
      attachments.push(...preparedImagePresentations(messageId, submission.images, prepared))
      modelText = designMessageWithImageFindings(
        modelText,
        submission.images.map((image) => image.file.name),
        findings
      )
    }
    setMessageAttachments(messageId, attachments)
    context.preview(null)
    sent = true
    dispatch()
    for (const image of submission.images) revokeImagePreviewURL(image.previewURL)
    await context.withTurn(currentChat, () =>
      currentChat
        .sendMessage({ ...message, parts: [{ type: 'text', text: modelText }] })
        .catch(() => undefined)
    )
  } finally {
    if (!sent) {
      context.preview(null)
      deleteMessageAttachments(messageId)
      deleteVisibleMessageText(messageId)
    }
  }
}
