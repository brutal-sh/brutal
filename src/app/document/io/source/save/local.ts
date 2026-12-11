import {
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'

import { createAutosave } from '@/app/document/autosave'
import { createSaveActions } from '@/app/document/io/save/actions'
import type { SourceContext, SourceSaveContext } from '@/app/document/io/source/types'
import type { DocumentSourceIdentity } from '@/app/document/io/types'
import { rememberRecentFile } from '@/app/recent-files'
import { createCanvasId } from '@/app/storage/id'
import { fileIdentitiesMatch, hasFileIdentity } from '@/app/tabs/open/identity'
import { isTauri } from '@/app/tauri/env'

async function fileTokenForSave(context: SourceContext, destination?: DocumentSourceIdentity) {
  const { options } = context
  const graph = options.editor.graph
  const root = graph.getNode(graph.rootId)
  if (!root) return undefined
  const field = OPEN_PENCIL_PLUGIN_DATA.penFileToken
  const current = readPluginData(root.pluginData, field)
  const source = options.getSourceIdentity()
  const bound = hasFileIdentity(source) || options.getStorageBinding() || options.getDownloadName()
  let copy = false
  if (destination && bound) {
    const same =
      source.path && destination.path && isTauri()
        ? await context.nativeSource.sameSource(source.path, destination.path)
        : await fileIdentitiesMatch(source, destination)
    copy = !same
  }
  if (!copy && current) return undefined
  const value = copy ? createCanvasId() : context.recovery.getRecoveryId()
  return {
    value,
    adopt: () => {
      if (options.editor.graph !== graph) return
      context.changes.adopt(() =>
        graph.updateNode(graph.rootId, {
          pluginData: withPluginData(root.pluginData, field, value)
        })
      )
    }
  }
}

export function createSourceFileSaves(context: SourceContext) {
  return createSaveActions({
    ...context.options,
    nativeSource: context.nativeSource,
    version: context.changes.capture,
    buildDocument: context.builders.buildDocument,
    fileTokenForSave: (destination) => fileTokenForSave(context, destination),
    startWatchingFile: () => {
      void context.fileWatch.start()
    },
    onWriteSuccess: async (version) => {
      await context.recovery.markProtectedVersion(version)
      const path = context.options.getFilePath()
      if (path && isTauri()) rememberRecentFile(path)
    },
    onDownloadSuccess: (version) => context.recovery.markProtectedVersion(version)
  })
}

export function createSourceAutosave(context: SourceSaveContext) {
  return createAutosave({
    state: context.options.state,
    version: context.changes.capture,
    getSavedVersion: context.options.getSavedVersion,
    hasWritableSource: context.options.hasWritableSource,
    saveCurrentDocument: async () => {
      await context.queue.serialize(() => context.queue.track(context.fileSaves.saveFigFile))
    }
  })
}
