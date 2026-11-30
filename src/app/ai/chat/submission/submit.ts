import type { UIMessage } from 'ai'
import { computed, markRaw, ref, shallowRef, type Ref, type ShallowRef } from 'vue'

import { withTextAttachments } from '@/app/ai/attachment/text/context'
import { appendSkillContext } from '@/app/ai/chat/context'
import { setVisibleMessageText } from '@/app/ai/chat/presentation'
import { sendAttachments } from '@/app/ai/chat/submission/attachments'
import { reportSubmissionError } from '@/app/ai/chat/submission/errors'
import type {
  ChatInstance,
  ChatSubmission,
  SubmissionOptions,
  SubmissionUndo
} from '@/app/ai/chat/submission/types'
import { invokedSkill } from '@/app/ai/skills/invoke'
import type { EditorStore } from '@/app/editor/active-store'

interface SubmissionContext {
  options: SubmissionOptions
  undone: SubmissionUndo
  preparing: Ref<boolean>
  preview: ShallowRef<UIMessage | null>
  active: AbortController | null
}

async function sendText(
  context: SubmissionContext,
  chat: ChatInstance,
  message: ChatSubmission
): Promise<void> {
  const previous = new Set(chat.messages.map((entry) => entry.id))
  await context.undone.withTurn(chat, () =>
    chat.sendMessage({ text: message.modelText }).catch(() => undefined)
  )
  const request = chat.messages.find((entry) => entry.role === 'user' && !previous.has(entry.id))
  if (request) setVisibleMessageText(request.id, message.displayText)
}

function hasFiles(submission: ChatSubmission): boolean {
  return submission.images.length > 0 || Boolean(submission.files?.length)
}

function plainSubmission(submission: ChatSubmission): boolean {
  return !hasFiles(submission) && submission.nodes.length === 0
}

function reportUnsent(context: SubmissionContext, submission: ChatSubmission): void {
  if (hasFiles(submission))
    context.options.reportError(context.options.messages.value.requestFailed)
}

async function prepareSend(
  context: SubmissionContext,
  submission: ChatSubmission,
  editor: EditorStore,
  operation: AbortController,
  dispatch: () => void
): Promise<void> {
  const { options, undone } = context
  const isCurrent = () =>
    context.active === operation && !operation.signal.aborted && options.getEditor() === editor
  const skill = await invokedSkill(submission.displayText)
  if (!isCurrent()) return
  const chat = await options.ensureChat()
  if (!isCurrent()) return
  if (!chat) {
    reportUnsent(context, submission)
    return
  }
  options.chat.value = markRaw(chat)
  const note = undone.note(submission.modelText, chat.messages)
  const message = {
    ...submission,
    modelText: withTextAttachments(appendSkillContext(note.text, skill), submission.files ?? [])
  }
  const previous = new Set(chat.messages.map((entry) => entry.id))
  if (plainSubmission(submission)) {
    dispatch()
    await sendText(context, chat, message)
  } else {
    await sendAttachments(
      {
        editor,
        signal: operation.signal,
        preview: (message) => {
          if (context.active === operation) context.preview.value = message
        },
        withTurn: undone.withTurn,
        isCurrent: () => isCurrent() && options.chat.value === chat
      },
      chat,
      message,
      dispatch
    )
  }
  const request = chat.messages.find((entry) => entry.role === 'user' && !previous.has(entry.id))
  if (request) undone.reported(chat, note.reports, request.id)
}

async function submit(context: SubmissionContext, submission: ChatSubmission): Promise<boolean> {
  const { options } = context
  const status = options.chat.value?.status ?? 'ready'
  if (status === 'streaming' || status === 'submitted' || context.preparing.value) {
    reportUnsent(context, submission)
    return false
  }
  const editor = options.getEditor()
  const operation = new AbortController()
  context.active = operation
  let sent = false
  const dispatch = () => {
    sent = true
    context.preparing.value = false
  }
  context.preparing.value = true
  options.clearFailure()
  try {
    await prepareSend(context, submission, editor, operation, dispatch)
  } catch (error) {
    if (!operation.signal.aborted && options.getEditor() === editor) {
      reportSubmissionError(options, error)
    }
  } finally {
    if (context.active === operation) {
      context.active = null
      context.preparing.value = false
      if (options.getEditor() === editor) await options.flush?.().catch(() => undefined)
    }
  }
  return sent
}

function readyChat(context: SubmissionContext): ChatInstance | null {
  const chat = context.options.chat.value
  if (!chat || context.preparing.value) return null
  return chat.status === 'ready' || chat.status === 'error' ? chat : null
}

export function createSubmissionLifecycle(options: SubmissionOptions, undone: SubmissionUndo) {
  const context: SubmissionContext = {
    options,
    undone,
    preparing: ref(false),
    preview: shallowRef(null),
    active: null
  }
  return {
    busy: computed(() => context.preparing.value),
    preview: computed(() => context.preview.value),
    submit: (submission: ChatSubmission) => submit(context, submission),
    readyChat: () => readyChat(context),
    cancel: () => {
      context.active?.abort()
      context.active = null
      context.preparing.value = false
      context.preview.value = null
    }
  }
}
