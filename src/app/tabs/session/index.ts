import { uniq } from 'es-toolkit'

import { openFileFromPath } from '@/app/shell/menu/files'
import { isTauri } from '@/app/tauri/env'

import {
  activeTab,
  getActiveTabId,
  getTabById,
  getTabsSnapshot,
  switchTab,
  type Tab
} from '../lifecycle'
import { isSavedDocumentPath, readDocumentTabSession, writeDocumentTabSession } from './storage'

function savedPath(tab: Tab): string | null {
  if (tab.kind !== 'document' || tab.store.state.preparation || tab.store.getStorageBinding())
    return null
  const path = tab.store.getDocumentFilePath()
  return path && isSavedDocumentPath(path) ? path : null
}

/** Remember only files with a local source after the workspace approves normal close. */
export function checkpointDocumentTabSession(): void {
  if (!isTauri()) return
  const paths = uniq(
    getTabsSnapshot().flatMap((tab) => {
      const path = savedPath(tab)
      return path ? [path] : []
    })
  )
  const activePath = activeTab.value ? savedPath(activeTab.value) : null
  writeDocumentTabSession({ paths, activePath })
}

/** Open documents one at a time through the ordinary native open and recovery path. */
export async function restoreDocumentTabSession(): Promise<void> {
  if (!isTauri()) return
  const home = activeTab.value
  if (home?.kind !== 'home' || getTabsSnapshot().length !== 1) return
  const session = readDocumentTabSession()
  if (!session) return

  const restored = new Map<string, string>()
  let expectedActiveId = home.id
  for (const path of uniq(session.paths)) {
    if (getActiveTabId() !== expectedActiveId) return
    try {
      await openFileFromPath(path)
    } catch {
      // A file can be missing or outside the current filesystem scope.
      continue
    }
    const opened = getTabById(getActiveTabId())
    if (!opened || savedPath(opened) !== path) return
    restored.set(path, opened.id)
    expectedActiveId = opened.id
  }
  if (getActiveTabId() !== expectedActiveId) return
  if (session.activePath === null) switchTab(home.id)
  else switchTab(restored.get(session.activePath) ?? restored.values().next().value ?? home.id)
}
