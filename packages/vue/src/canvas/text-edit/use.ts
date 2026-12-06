import { useEventListener } from '@vueuse/core'
import { shallowRef, type Ref } from 'vue'

import type { Editor } from '@open-pencil/core'

import { createTextClipboardActions } from './clipboard'
import { createCaretBlink, createTextCompositionHandlers, createTextEditActions } from './editing'
import { createTextFormattingActions } from './formatting'
import { createTextKeyDownHandler } from './keyboard'
import { createTextListActions } from './paragraphs'
import { CANVAS_TEXT_DELETE, useTextEditingSession } from './textarea'

/**
 * Bridges DOM text input and the editor's canvas text-editing model.
 *
 * This composable manages textarea-backed input, IME composition, caret
 * blinking, keyboard editing behavior, text formatting shortcuts, and syncing
 * text/style-run updates back into the scene graph.
 */
export function useTextEdit(
  canvasRef: Ref<HTMLCanvasElement | null>,
  store: Editor,
  options?: { isEnabled?: () => boolean }
) {
  const textareaRef = shallowRef<HTMLTextAreaElement | null>(null)
  const { resetBlink, stopBlink } = createCaretBlink(store)
  const {
    getEditingNode,
    insertText,
    replaceComposedText,
    restoreComposition,
    finishComposition,
    deleteText
  } = createTextEditActions(store)
  const { toggleBold, toggleItalic, toggleUnderline } = createTextFormattingActions(store)
  const { toggleListType, changeIndentation } = createTextListActions(store)

  const { handleCopy, handleCut, handlePaste } = createTextClipboardActions({
    store,
    insertText,
    deleteText,
    resetBlink
  })
  const {
    isComposing,
    onCompositionStart,
    onCompositionUpdate,
    onCompositionEnd,
    onInput,
    resetComposition
  } = createTextCompositionHandlers({
    textareaRef,
    getEditingNode,
    insertText,
    replaceComposedText,
    restoreComposition,
    finishComposition,
    resetBlink
  })

  const onKeyDown = createTextKeyDownHandler({
    store,
    canvasRef,
    getEditingNode,
    isComposing,
    insertText,
    deleteText,
    resetBlink,
    handleCopy,
    handleCut,
    handlePaste,
    toggleBold,
    toggleItalic,
    toggleUnderline,
    toggleListType,
    changeIndentation
  })

  useEventListener(textareaRef, 'input', onInput)
  useEventListener(textareaRef, 'compositionstart', onCompositionStart)
  useEventListener(textareaRef, 'compositionupdate', onCompositionUpdate)
  useEventListener(textareaRef, 'compositionend', onCompositionEnd)
  useEventListener(textareaRef, 'keydown', onKeyDown)
  useEventListener(textareaRef, CANVAS_TEXT_DELETE, () => {
    const node = getEditingNode()
    if (!node || isComposing()) return
    // Keep a menu deletion's Undo separate from the typing that preceded it.
    store.runTextEditStep(() => undefined)
    deleteText(node, false)
    resetBlink()
  })
  useEventListener(canvasRef, 'mousedown', (event) => {
    const textarea = textareaRef.value
    if (event.button !== 0 || !store.state.editingTextId || !textarea) return
    // Keep the native mousedown default from focusing the canvas over the text input.
    event.preventDefault()
    textarea.focus({ preventScroll: true })
  })

  useTextEditingSession({
    store,
    textareaRef,
    resetBlink,
    stopBlink,
    resetComposition,
    isEnabled: options?.isEnabled
  })
}
