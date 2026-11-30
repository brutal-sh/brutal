import { basename, dirname, relative } from 'pathe'

import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'
import { parsePenDocument } from '@open-pencil/pen'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { OPEN_PENCIL_PLUGIN_DATA, readPluginData } from '@open-pencil/scene-graph/plugin-data'

import { documentAssetReader } from '@/app/document/io/assets'
import { yieldToUI } from '@/app/document/io/browser'
import { applyImportedDocument } from '@/app/document/io/imported-document'
import { captureReloadState, restoreReloadState } from '@/app/document/io/reload/state'
import { appIcons } from '@/app/editor/icons/provider'
import type { EditorStore } from '@/app/editor/session'
import { notificationMessages } from '@/app/i18n/notifications'
import { getTabForStore } from '@/app/tabs/lifecycle'

const io = new IORegistry(BUILTIN_IO_FORMATS)

export function missingPenLibraries(graph: SceneGraph) {
  return readPluginData(
    graph.getNode(graph.rootId)?.pluginData,
    OPEN_PENCIL_PLUGIN_DATA.penMissingLibraryImports
  )
}

export function penLibraryName(source: string) {
  return basename(decodeURIComponent(source))
}

export async function locatePenLibrary(path: string, source: string): Promise<string | null> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const folder = dirname(path)
  const selected = await open({
    title: notificationMessages.get().locatePenLibrary({ name: penLibraryName(source) }),
    defaultPath: folder,
    filters: [{ name: 'Pen library', extensions: ['pen'] }],
    multiple: false
  })
  // Core checks the relative source; the file reader checks the resolved path and links.
  return selected ? relative(folder, selected).split('/').map(encodeURIComponent).join('/') : null
}

export async function recoverPenLibrary(store: EditorStore, alias: string): Promise<void> {
  const initial = store.graph
  const source = missingPenLibraries(initial)?.[alias]
  const path = store.getDocumentFilePath()
  if (!path || !source || store.state.readOnly) return
  const isCurrent = () =>
    getTabForStore(store) !== undefined &&
    store.graph === initial &&
    store.getDocumentFilePath() === path &&
    !store.state.readOnly
  const relocated = await locatePenLibrary(path, source)
  if (relocated === null || !isCurrent()) return
  const version = store.captureVersion()
  const assertCurrent = () => {
    if (!isCurrent() || store.captureVersion() !== version)
      throw new DOMException('Document changed while reconnecting its library', 'AbortError')
  }

  const load = store.preparationController.begin({
    kind: 'document-reload',
    subject: penLibraryName(source)
  })
  try {
    const saved = await io.writeDocument('pen', initial)
    const design = parsePenDocument(
      typeof saved.data === 'string' ? saved.data : new TextDecoder().decode(saved.data)
    )
    design.imports = { ...design.imports, [alias]: relocated }
    const result = await io.readDocument(
      {
        name: basename(path),
        data: new TextEncoder().encode(JSON.stringify(design)),
        readAsset: documentAssetReader(path),
        preserveMissingPenLibraries: true,
        signal: load.signal
      },
      { icons: appIcons, yieldToHost: yieldToUI }
    )
    assertCurrent()
    if (missingPenLibraries(result.graph)?.[alias])
      throw new Error(
        notificationMessages.get().penLibraryStillMissing({ name: penLibraryName(relocated) })
      )
    await applyImportedDocument(store, result.graph, load, assertCurrent, (reconnected) => {
      const viewport = captureReloadState(store.state)
      const selected = [...store.state.selectedIds]
      const show = (graph: SceneGraph) => {
        store.adoptChanges(() => store.replaceGraph(graph))
        restoreReloadState(store, store.state, viewport)
        store.select(selected.filter((id) => graph.getNode(id)))
      }
      show(reconnected)
      store.undo.push({
        label: notificationMessages.get().reconnectPenLibrary,
        forward: () => show(reconnected),
        inverse: () => show(initial)
      })
    })
    load.complete()
  } catch (error) {
    if (load.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      load.cancel('superseded')
      return
    }
    load.fail({
      code: 'decode-failed',
      message: error instanceof Error ? error.message : String(error),
      retryable: true
    })
    throw error
  }
}
