import { basename } from 'pathe'
import { ref, shallowRef } from 'vue'

import { preparePenSnapshot, type PenSnapshotDependency } from '@open-pencil/core/io'
import { filesMessages } from '@open-pencil/vue/i18n'

import {
  bundleExportFiles,
  getExportBytes,
  saveExportedFile,
  type ExportedFile
} from '@/app/document/export/files'
import { documentAssetReader } from '@/app/document/io/assets'
import { downloadBlob } from '@/app/document/io/browser'
import { getActiveEditorStoreOrNull, type EditorStore } from '@/app/editor/active-store'
import { toast } from '@/app/shell/ui'

export const snapshotExportOpen = ref(false)
export const snapshotExportBusy = ref(false)
export const snapshotExport = shallowRef<{
  file: ExportedFile
  name: string
  sources: ReadonlyMap<string, string>
  missingDependencies: readonly PenSnapshotDependency[]
} | null>(null)

export async function requestSnapshotExport(store: EditorStore): Promise<void> {
  if (snapshotExportBusy.value) return
  snapshotExportBusy.value = true
  const { graph } = store
  const path = store.getDocumentFilePath()
  const preview = snapshotExport.value
  const isCurrent = () =>
    getActiveEditorStoreOrNull()?.graph === graph &&
    store.graph === graph &&
    store.getDocumentFilePath() === path &&
    (!preview || (snapshotExportOpen.value && snapshotExport.value === preview))
  try {
    const sources = await store.collectScriptSources({ omitUnavailable: true })
    if (!isCurrent()) return
    const version = store.state.sceneVersion
    const result = await preparePenSnapshot(graph, sources, documentAssetReader(path ?? undefined))
    if (!isCurrent()) return
    if (version !== store.state.sceneVersion) {
      toast.error(filesMessages.get().snapshotFailed)
      return
    }
    const name =
      basename(store.state.documentName || 'Untitled').replace(/\.pen$/i, '') || 'Untitled'
    snapshotExport.value = {
      name,
      sources: result.sources,
      missingDependencies: result.missingDependencies,
      file: {
        bytes: getExportBytes(result.data),
        assets: result.assets,
        fileName: `${name}.pen`,
        format: 'PEN',
        ext: '.pen',
        mime: result.mimeType
      }
    }
    snapshotExportOpen.value = true
  } catch (error) {
    if (isCurrent()) {
      toast.error(error instanceof Error ? error.message : filesMessages.get().snapshotFailed)
    }
  } finally {
    snapshotExportBusy.value = false
  }
}

export async function saveSnapshotExport(allowIncomplete: boolean): Promise<void> {
  const snapshot = snapshotExport.value
  if (!snapshot || snapshotExportBusy.value) return
  if (snapshot.missingDependencies.length && !allowIncomplete) return
  snapshotExportBusy.value = true
  try {
    const saved = await saveExportedFile(
      bundleExportFiles([snapshot.file]),
      `${snapshot.name}-snapshot.zip`,
      'ZIP',
      '.zip',
      'application/zip',
      downloadBlob
    )
    if (saved && snapshotExport.value === snapshot) snapshotExportOpen.value = false
  } catch (error) {
    toast.error(error instanceof Error ? error.message : filesMessages.get().snapshotFailed)
  } finally {
    snapshotExportBusy.value = false
  }
}
