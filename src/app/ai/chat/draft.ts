import { computed, onScopeDispose, ref, type Ref } from 'vue'

import { isSVGFile } from '@open-pencil/scene-graph/images'

import {
  createImagePreviewURL,
  isAttachableImageFile,
  rasterizeSVGAttachment,
  revokeImagePreviewURL,
  validateImageAttachmentFile
} from '@/app/ai/attachment/image/prepare'
import { MAX_IMAGE_ATTACHMENTS, type ImageAttachmentDraft } from '@/app/ai/attachment/image/types'
import { prepareTextAttachment } from '@/app/ai/attachment/text/prepare'
import type { TextAttachmentDraft } from '@/app/ai/attachment/text/types'
import type { ChatSubmission } from '@/app/ai/chat/submission/types'

type ReportError = (message: string) => void

interface DraftState {
  images: Ref<ImageAttachmentDraft[]>
  textFiles: Ref<TextAttachmentDraft[]>
  pending: Ref<number>
  generation: number
}

async function addFile(
  state: DraftState,
  file: File,
  generation: number,
  reportError: ReportError
): Promise<void> {
  if (!isAttachableImageFile(file)) {
    const prepared = await prepareTextAttachment(file)
    if (generation === state.generation) state.textFiles.value.push(prepared)
    return
  }
  const image = isSVGFile(file) ? await rasterizeSVGAttachment(file) : file
  if (generation !== state.generation) return
  addImage(state, image, reportError)
}

function addImage(state: DraftState, file: File, reportError: ReportError): boolean {
  if (state.images.value.length >= MAX_IMAGE_ATTACHMENTS) {
    reportError(`You can attach up to ${MAX_IMAGE_ATTACHMENTS} images.`)
    return false
  }
  const error = validateImageAttachmentFile(file)
  if (error) {
    reportError(error)
    return false
  }
  state.images.value.push({ file, previewURL: createImagePreviewURL(file) })
  return true
}

async function addFiles(state: DraftState, files: File[], reportError: ReportError): Promise<void> {
  const generation = state.generation
  state.pending.value++
  try {
    for (const file of files) {
      if (generation !== state.generation) return
      try {
        await addFile(state, file, generation, reportError)
      } catch (error) {
        if (generation === state.generation) {
          reportError(error instanceof Error ? error.message : String(error))
        }
      }
    }
  } finally {
    state.pending.value--
  }
}

function takeDraft(state: DraftState) {
  state.generation++
  const draft = { images: state.images.value, files: state.textFiles.value }
  state.images.value = []
  state.textFiles.value = []
  return draft
}

function clearDraft(state: DraftState): void {
  const draft = takeDraft(state)
  for (const image of draft.images) revokeImagePreviewURL(image.previewURL)
}

function restoreDraft(state: DraftState, submission: ChatSubmission): void {
  state.images.value = [...submission.images, ...state.images.value]
  const files = submission.files ?? []
  const hasBrowserElement = state.textFiles.value.some((file) => file.source === 'browser-element')
  state.textFiles.value = [
    ...files.filter((file) => !hasBrowserElement || file.source !== 'browser-element'),
    ...state.textFiles.value
  ]
}

function removeImage(state: DraftState, index: number): void {
  revokeImagePreviewURL(state.images.value[index].previewURL)
  state.images.value.splice(index, 1)
}

/** An open document owns the draft even while its composer is unmounted. */
export function createChatDraft() {
  const text = ref('')
  const state: DraftState = {
    images: ref([]),
    textFiles: ref([]),
    pending: ref(0),
    generation: 0
  }
  let disposed = false
  onScopeDispose(() => {
    disposed = true
    clearDraft(state)
  })
  return {
    text,
    images: state.images,
    textFiles: state.textFiles,
    preparing: computed(() => state.pending.value > 0),
    addFiles: (files: File[], reportError: ReportError) => addFiles(state, files, reportError),
    async addCapturedImage(
      capture: () => Promise<File>,
      isSourceCurrent: () => boolean,
      reportError: ReportError
    ) {
      if (disposed) return false
      const generation = state.generation
      const isCurrent = () => generation === state.generation && isSourceCurrent()
      state.pending.value++
      try {
        const file = await capture()
        return isCurrent() && addImage(state, file, reportError)
      } catch (error) {
        if (isCurrent()) reportError(error instanceof Error ? error.message : String(error))
        return false
      } finally {
        state.pending.value--
      }
    },
    setBrowserElement(file: File, text: string) {
      if (disposed) return
      state.textFiles.value = [
        ...state.textFiles.value.filter((attachment) => attachment.source !== 'browser-element'),
        { file, text, source: 'browser-element' }
      ]
    },
    take: () => takeDraft(state),
    restore: (submission: ChatSubmission) => restoreDraft(state, submission),
    restoreUnsent(submission: ChatSubmission) {
      if (disposed || text.value.trim()) {
        for (const image of submission.images) revokeImagePreviewURL(image.previewURL)
        return
      }
      text.value = submission.draftText ?? submission.displayText
      restoreDraft(state, submission)
    },
    removeImage: (index: number) => removeImage(state, index),
    removeTextFile: (index: number) => state.textFiles.value.splice(index, 1)
  }
}

export type ChatDraft = ReturnType<typeof createChatDraft>
