import type { ClipboardImageResolution, Editor } from '@open-pencil/core'
import { filesMessages } from '@open-pencil/vue/i18n'

import { toast } from '@/app/shell/ui'

export function notifyClipboardImageResolution({
  source,
  total,
  missing,
  fetchAttempted
}: ClipboardImageResolution) {
  const messages = filesMessages.get()
  if (source === 'pen') {
    toast.warning(messages.penClipboardImagesMissing)
    return
  }
  if (!fetchAttempted) {
    toast.warning(
      total === 1
        ? messages.clipboardImageUnavailableWeb
        : messages.clipboardImagesUnavailableWeb({ count: total })
    )
    return
  }

  toast.error(
    missing === 1
      ? messages.clipboardImageFetchFailed
      : messages.clipboardImagesFetchFailed({ count: missing })
  )
}

export function bindClipboardNotifications(editor: Editor) {
  return editor.onEditorEvent('clipboard:images-missing', notifyClipboardImageResolution)
}
