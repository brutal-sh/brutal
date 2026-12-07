import { uniq } from 'es-toolkit'
import { isAbsolute } from 'pathe'
import * as v from 'valibot'

import { WRITABLE_DOCUMENT_NAME } from '@/app/document/io/names'
import { openFileFromPath } from '@/app/shell/menu/files'
import { isTauri } from '@/app/tauri/env'

import { activeTab, getTabsSnapshot, switchTab, type Tab } from './lifecycle'

const storageKey = 'open-pencil:document-tab-session-v1'

function isSavedDocumentPath(path: string): boolean {
  return isAbsolute(path) && !path.includes('\0') && WRITABLE_DOCUMENT_NAME.test(path)
}

const savedDocumentPathSchema = v.pipe(v.string(), v.check(isSavedDocumentPath))
const tabSessionSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({
    paths: v.array(savedDocumentPathSchema),
    activePath: v.nullable(savedDocumentPathSchema)
  })
)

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
  try {
    if (paths.length) localStorage.setItem(storageKey, JSON.stringify({ paths, activePath }))
    else localStorage.removeItem(storageKey)
  } catch (error) {
    console.warn('[Tabs] Could not checkpoint the saved document session', error)
  }
}

function readSession() {
  try {
    const saved = v.safeParse(tabSessionSchema, localStorage.getItem(storageKey))
    return saved.success ? saved.output : null
  } catch {
    return null
  }
}

/** Open documents one at a time through the ordinary native open and recovery path. */
export async function restoreDocumentTabSession(): Promise<void> {
  if (!isTauri()) return
  const home = activeTab.value
  if (home?.kind !== 'home' || getTabsSnapshot().length !== 1) return
  const session = readSession()
  if (!session) return

  const restored = new Map<string, string>()
  let expectedActiveId = home.id
  for (const path of uniq(session.paths)) {
    if (activeTab.value?.id !== expectedActiveId) return
    try {
      await openFileFromPath(path)
    } catch {
      // A file can be missing or outside the current filesystem scope.
      continue
    }
    const opened = activeTab.value
    if (!opened || savedPath(opened) !== path) return
    restored.set(path, opened.id)
    expectedActiveId = opened.id
  }
  if (activeTab.value?.id !== expectedActiveId) return
  if (session.activePath === null) switchTab(home.id)
  else switchTab(restored.get(session.activePath) ?? restored.values().next().value ?? home.id)
}
