import { useEditorCommands, type EditorCommandId } from '@open-pencil/vue/editor/commands'

import { requestSnapshotExport } from '@/app/document/export/snapshot'
import { useEditorStore } from '@/app/editor/active-store'
import { clearRecentFiles, forgetRecentFile, recentLocalFileAt } from '@/app/recent-files'
import { runFocusedCommand } from '@/app/shell/commands/focused'
import { createSharedEditorMenuActions } from '@/app/shell/menu/actions/editor'
import { createExportMenuActions } from '@/app/shell/menu/actions/export'
import { createSelectionMenuActions } from '@/app/shell/menu/actions/selection'
import { watchNativeMenuFeatures } from '@/app/shell/menu/features'
import { openFileDialog, openFileFromPath, reopenClosedTab } from '@/app/shell/menu/files'
import { importCanvasFileDialog } from '@/app/shell/menu/import'
import { useNativeMenuEvents } from '@/app/shell/menu/native-events'
import { OPEN_RECENT_EVENT_PREFIX, watchRecentFilesMenu } from '@/app/shell/menu/recent-files'
import { createSaveMenuActions } from '@/app/shell/menu/save-actions'
import { APP_MENU_SCHEMA, type AppMenuEntry } from '@/app/shell/menu/schema'
import { SHELL_MENU_IDS } from '@/app/shell/menu/shell'
import { useAppTheme } from '@/app/shell/theme'
import { createTab, closeTab, activeTab, switchAdjacentTab } from '@/app/tabs'
import { isTauri } from '@/app/tauri/env'

function commandMenuIds(entries: readonly AppMenuEntry[]): EditorCommandId[] {
  return entries.flatMap((entry) => {
    if (entry.type === 'separator') return []
    return [...(entry.command ? [entry.command] : []), ...commandMenuIds(entry.sub ?? [])]
  })
}

const store = useEditorStore()
const COMMAND_MENU_IDS = new Set<EditorCommandId>(
  APP_MENU_SCHEMA.flatMap((group) => commandMenuIds(group.items))
)

export function useEditorMenu() {
  if (!isTauri()) return

  watchRecentFilesMenu()
  watchNativeMenuFeatures()

  const { setTheme } = useAppTheme()
  const { runCommand } = useEditorCommands()

  const actions: Partial<Record<string, () => void>> = {
    'export-snapshot': () => {
      void requestSnapshotExport(store)
    },
    new: () => createTab(),
    open: () => void openFileDialog(),
    close: () => {
      if (activeTab.value) void closeTab(activeTab.value.id)
    },
    'reopen-closed-tab': () => void reopenClosedTab(),
    'previous-tab': () => switchAdjacentTab(-1),
    'next-tab': () => switchAdjacentTab(1),
    ...createSaveMenuActions(store),
    'import-canvas': importCanvasFileDialog,
    ...createExportMenuActions(store),
    autosave: () => {
      store.state.autosaveEnabled = !store.state.autosaveEnabled
    },
    ...createSelectionMenuActions(store),
    ...createSharedEditorMenuActions(setTheme)
  }

  useNativeMenuEvents((id) => {
    if (id === 'clear-recent-files') {
      void clearRecentFiles()
      return
    }
    if (id.startsWith(OPEN_RECENT_EVENT_PREFIX)) {
      const index = Number(id.slice(OPEN_RECENT_EVENT_PREFIX.length))
      const path = Number.isInteger(index) ? recentLocalFileAt(index) : null
      if (path) {
        void openFileFromPath(path, { reselectIfDenied: true }).catch((error) => {
          if (error instanceof DOMException && error.name === 'AbortError') return
          forgetRecentFile(path)
          console.warn('[Recent files] Failed to open file', error)
        })
      }
      return
    }
    if (SHELL_MENU_IDS.has(id)) return
    if (COMMAND_MENU_IDS.has(id as EditorCommandId)) {
      runFocusedCommand(store, runCommand, id as EditorCommandId)
      return
    }
    actions[id]?.()
  })
}
