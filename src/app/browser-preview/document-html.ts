import type { invoke } from '@tauri-apps/api/core'
import * as v from 'valibot'

export async function chooseDocumentHTML(
  callNative: typeof invoke,
  requestId: string,
  document: string,
  address: string,
  canvasSession?: string
) {
  return v.parse(
    v.boolean(),
    await callNative('browser_preview_choose_document_html', {
      requestId,
      document,
      address,
      ...(canvasSession ? { canvasSession } : {})
    })
  )
}

export async function discardDocumentHTML(
  callNative: typeof invoke,
  requestId: string,
  canvasSession?: string
) {
  await callNative('browser_preview_discard_document_html', {
    requestId,
    ...(canvasSession ? { canvasSession } : {})
  })
}
