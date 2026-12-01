import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import * as v from 'valibot'

const popupNoticeSchema = v.object({ id: v.string(), origin: v.string() })
export type BrowserPopupNotice = v.InferOutput<typeof popupNoticeSchema>
export type BrowserPopupChoice = 'here' | 'canvas' | 'window' | 'cancel'

export async function listenBrowserPopups(
  offered: (notice: BrowserPopupNotice) => void,
  dismissed: (id: string) => void
) {
  const stopDismissed = await listen<unknown>('browser-popup-dismissed', ({ payload }) => {
    if (typeof payload === 'string') dismissed(payload)
  })
  try {
    const stopOffered = await listen<unknown>('browser-popup-request', ({ payload }) => {
      const notice = v.safeParse(popupNoticeSchema, payload)
      if (notice.success) offered(notice.output)
    })
    return () => {
      stopOffered()
      stopDismissed()
    }
  } catch (reason) {
    stopDismissed()
    throw reason
  }
}

export function resolveBrowserPopup(id: string, choice: BrowserPopupChoice) {
  return invoke<string | null>('browser_popup_resolve', { id, choice })
}
