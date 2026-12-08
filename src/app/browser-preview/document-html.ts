import type { invoke } from '@tauri-apps/api/core'
import { tryOnScopeDispose } from '@vueuse/core'
import * as v from 'valibot'

export function useBlockedLocalHTMLNavigation(onBlocked: (sessionId: string | null) => void) {
  let disposed = false
  let stop: (() => void) | undefined
  tryOnScopeDispose(() => {
    disposed = true
    stop?.()
  })
  void import('@tauri-apps/api/event')
    .then(({ listen }) =>
      listen<unknown>('browser-preview:local-navigation-blocked', ({ payload }) => {
        if (!disposed && (payload === null || typeof payload === 'string')) onBlocked(payload)
      })
    )
    .then((unlisten) => {
      if (disposed) unlisten()
      else stop = unlisten
      return undefined
    })
    .catch((error: unknown) =>
      console.warn('[Browser preview] Could not listen for blocked links', error)
    )
}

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
