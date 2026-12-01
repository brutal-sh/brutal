import type { CopyOptions } from '@open-pencil/core'
import { FigAuthoredInstanceChildrenError } from '@open-pencil/fig/node-change'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import type { EditorStore } from '@/app/editor/active-store'
import { isDesignClipboardHTML } from '@/app/editor/clipboard/html'
import {
  clearInMemoryClipboardHTML,
  getInMemoryClipboardHTML,
  setInMemoryClipboardPayload
} from '@/app/editor/clipboard/memory'
import { pasteClipboardHTML, pasteLayerText } from '@/app/editor/clipboard/paste/content'
import type { SystemClipboard } from '@/app/editor/clipboard/system/types'
import { toast } from '@/app/shell/ui'
import {
  readTauriClipboardHTML,
  readTauriClipboardText,
  writeTauriClipboardHTML,
  writeTauriClipboardText
} from '@/app/tauri/clipboard'
import { isTauri } from '@/app/tauri/env'

async function copySelection(store: EditorStore, options?: CopyOptions): Promise<boolean> {
  if (!isTauri()) return false
  try {
    const payload = await store.prepareCopy(options)
    const { html, plainText } = payload
    if (!html && !plainText) return false
    if (html) {
      await writeTauriClipboardHTML(html, plainText)
      setInMemoryClipboardPayload(payload)
    } else {
      await writeTauriClipboardText(plainText)
      clearInMemoryClipboardHTML()
    }
    return true
  } catch (error) {
    if (error instanceof FigAuthoredInstanceChildrenError) toast.error(error.message)
    else console.warn('Tauri clipboard copy failed', error)
    return false
  }
}

async function pasteSelection(store: EditorStore, cursorPos?: Vector): Promise<boolean> {
  if (!isTauri()) return false
  try {
    const html = await readTauriClipboardHTML()
    if (html && isDesignClipboardHTML(html)) {
      await pasteClipboardHTML(store, html, cursorPos)
      return true
    }
    const text = await readTauriClipboardText()
    if (text && isDesignClipboardHTML(text)) {
      await pasteClipboardHTML(store, text, cursorPos)
      return true
    }
    if (text && (await pasteLayerText(store, text, cursorPos))) return true
    const matchingMemoryHTML = getInMemoryClipboardHTML(text ?? '')
    if (matchingMemoryHTML && isDesignClipboardHTML(matchingMemoryHTML)) {
      await pasteClipboardHTML(store, matchingMemoryHTML, cursorPos)
      return true
    }
    return false
  } catch (error) {
    console.warn('Tauri clipboard paste failed', error)
    return false
  }
}

export const tauriSystemClipboard: SystemClipboard = {
  copy: copySelection,
  paste: pasteSelection
}
