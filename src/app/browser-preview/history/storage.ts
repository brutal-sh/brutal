import { invoke } from '@tauri-apps/api/core'
import { useEventListener } from '@vueuse/core'
import * as v from 'valibot'

import { forgetDockRestartVisits } from '../restart/storage'
import { BROWSER_HISTORY_STORAGE_KEY } from './model'
import { browserHistoryGenerationSchema } from './schema'
import { createBrowserHistoryState } from './state'

const history = createBrowserHistoryState(
  () => localStorage,
  async (url) =>
    v.parse(browserHistoryGenerationSchema, await invoke('clear_browser_preview_visits', { url }))
)

useEventListener('storage', (event) => {
  if (event.key === BROWSER_HISTORY_STORAGE_KEY || event.key === null) history.refresh()
})

export const {
  entries: browserHistory,
  error: browserHistoryError,
  pending: updatingBrowserHistory,
  remember: rememberBrowserVisit
} = history

export async function removeBrowserVisit(url: string) {
  if (!(await history.remove(url))) return false
  forgetDockRestartVisits(url)
  return true
}

export async function clearBrowserHistory() {
  if (!(await history.clear())) return false
  forgetDockRestartVisits()
  return true
}
