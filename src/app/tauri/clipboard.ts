import { invoke } from '@tauri-apps/api/core'
import { readText, writeHtml, writeText } from '@tauri-apps/plugin-clipboard-manager'

import { isTauri } from '@/app/tauri/env'

export async function writeTauriClipboardHTML(html: string, plainText: string) {
  if (!isTauri()) return false
  await writeHtml(html, plainText)
  return true
}

export async function writeTauriClipboardText(text: string) {
  if (!isTauri()) return false
  await writeText(text)
  return true
}

export async function readTauriClipboardText() {
  if (!isTauri()) return null
  return readText()
}

export async function readTauriClipboardHTML(): Promise<string | null> {
  if (!isTauri()) return null
  try {
    return await invoke<string | null>('read_clipboard_html')
  } catch (error) {
    console.warn('Native HTML clipboard read failed', error)
    return null
  }
}
