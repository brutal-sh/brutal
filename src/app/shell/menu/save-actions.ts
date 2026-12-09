import { isCanvasTextInput } from '@open-pencil/vue/canvas/text-edit'

import { openVersionDialog, openVersionHistory } from '@/app/cloud/integration'
import type { EditorStore } from '@/app/editor/active-store'
import { openSaveTo } from '@/app/storage/save-to/session'

// Adapted from Danila Poyarkov's OpenPencil #1892 (6a8d84128549de4cfa988c2246c1605ec55a3476).
// Inspector fields commit on blur. Canvas text already updates the document as it is typed.
function commitFocusedField() {
  if (typeof document === 'undefined') return
  const active = document.activeElement
  if (
    !(active instanceof HTMLElement) ||
    isCanvasTextInput(active) ||
    active.closest('[data-editor-input-surface]')
  )
    return
  if (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    active.isContentEditable
  )
    active.blur()
}

export function createSaveMenuActions(store: EditorStore) {
  return {
    save: () => {
      commitFocusedField()
      void store.saveFigFile()
    },
    'save-as': () => {
      commitFocusedField()
      void store.saveFigFileAs()
    },
    'save-to': () => void openSaveTo(store),
    'save-version': () => openVersionDialog(store),
    'version-history': () => openVersionHistory(store)
  }
}
