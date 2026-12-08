import { invoke } from '@tauri-apps/api/core'

import {
  documentNameFromFigPath,
  downloadNameFromPath,
  documentDownloadName,
  WRITABLE_DOCUMENT_NAME,
  isWritableDocumentFormat
} from '@/app/document/io/names'
import { validateRecoveryFileSource } from '@/app/document/io/source/recovery'
import type { SourceContext } from '@/app/document/io/source/types'
import type { StorageDocumentBinding } from '@/app/integrations/storage/types'
import { forgetRecentFile, rememberRecentFile } from '@/app/recent-files'
import { isTauri } from '@/app/tauri/env'
import { trackDocumentFormat } from '@/app/telemetry'

interface FileSource {
  fileName: string
  sourceFormat: string
  handle?: FileSystemFileHandle
  path?: string
}

function markDocumentSaved(context: SourceContext) {
  context.changes.markSaved()
  context.options.setSavedVersion(context.changes.capture())
}

function renameDocument(context: SourceContext, name: string) {
  const { state, getStorageBinding } = context.options
  const trimmed = name.trim()
  if (state.readOnly || !trimmed || trimmed === state.documentName) return
  state.documentName = trimmed
  // Storage keeps the name with the document; a file's name is its path.
  if (getStorageBinding()) context.changes.markChanged()
}

function setDocumentSource(
  context: SourceContext,
  { fileName, sourceFormat, handle, path }: FileSource
) {
  const {
    stopWatchingFile,
    setStorageBinding,
    setFileHandle,
    setFilePath,
    setDownloadName,
    setSourceIdentity
  } = context.options
  context.nativeSource.clear()
  context.fileWatch.reset()
  stopWatchingFile()
  setStorageBinding(null)
  const writable = isWritableDocumentFormat(sourceFormat)
  setFileHandle(writable ? (handle ?? null) : null)
  setFilePath(writable ? (path ?? null) : null)
  setDownloadName(documentDownloadName(fileName, sourceFormat))
  setSourceIdentity({ handle: handle ?? null, path: path ?? null })
  markDocumentSaved(context)
  void context.recovery.markProtectedVersion(context.changes.capture())
  trackDocumentFormat('document_opened', sourceFormat)
  if (writable && (handle || path)) void context.fileWatch.start()
}

function setStorageDocumentSource(
  context: SourceContext,
  binding: StorageDocumentBinding,
  documentName: string
) {
  const {
    stopWatchingFile,
    setFileHandle,
    setFilePath,
    setDownloadName,
    setSourceIdentity,
    setStorageBinding,
    state
  } = context.options
  context.nativeSource.clear()
  context.fileWatch.reset()
  stopWatchingFile()
  setFileHandle(null)
  setFilePath(null)
  setDownloadName(`${documentName}.fig`)
  setSourceIdentity({ handle: null, path: null })
  setStorageBinding(binding)
  state.documentName = documentName
  state.autosaveEnabled = true
  markDocumentSaved(context)
  void context.recovery.markProtectedVersion(context.changes.capture())
}

export function setPlannedFilePath(context: SourceContext, path: string) {
  const {
    stopWatchingFile,
    setStorageBinding,
    setFileHandle,
    setFilePath,
    setDownloadName,
    state
  } = context.options
  stopWatchingFile()
  setStorageBinding(null)
  setFileHandle(null)
  setFilePath(path)
  const downloadName = downloadNameFromPath(path)
  setDownloadName(downloadName)
  state.documentName = documentNameFromFigPath(downloadName)
}

export function restoreRecoverySource(context: SourceContext, input: unknown) {
  const source = validateRecoveryFileSource(input)
  const options = context.options
  context.fileWatch.defer()
  options.setStorageBinding(null)
  options.setFileHandle(source.identity.handle)
  options.setFilePath(source.identity.path)
  options.setDownloadName(source.fileName)
  options.setSourceIdentity(source.identity)
  context.nativeSource.restore(source.identity.path, source.nativeHash)
  // Restoring unsaved edits must not write them back before an explicit save.
  options.state.autosaveEnabled = false
}

function localRenamePath(context: SourceContext): string | null {
  const { getFilePath, getSourceIdentity, state } = context.options
  const path = getFilePath()
  return isTauri() &&
    path &&
    path === getSourceIdentity().path &&
    !state.readOnly &&
    WRITABLE_DOCUMENT_NAME.test(path)
    ? path
    : null
}

function renameLocalDocument(context: SourceContext, path: string, name: string) {
  return context.queue.serialize(async () => {
    if (path !== localRenamePath(context)) throw new Error('The local document has changed.')
    const { options, nativeSource } = context
    options.stopWatchingFile()
    try {
      const renamed = await invoke<string>('rename_document_file', { path, name })
      if (renamed !== path) {
        const fileName = downloadNameFromPath(renamed)
        nativeSource.move(path, renamed)
        options.setFilePath(renamed)
        options.setDownloadName(fileName)
        options.setSourceIdentity({ handle: null, path: renamed })
        options.state.documentName = documentNameFromFigPath(fileName)
        forgetRecentFile(path)
        rememberRecentFile(renamed)
        if (context.changes.hasUnsavedChanges()) void context.recovery.persistNow()
      }
      return true
    } finally {
      void context.fileWatch.start()
    }
  })
}

export function createSourceIdentityActions(context: SourceContext) {
  return {
    renameDocument: (name: string) => renameDocument(context, name),
    getLocalRenamePath: () => localRenamePath(context),
    renameLocalDocument: (path: string, name: string) => renameLocalDocument(context, path, name),
    setDocumentSource: (
      fileName: string,
      sourceFormat: string,
      handle?: FileSystemFileHandle,
      path?: string
    ) => setDocumentSource(context, { fileName, sourceFormat, handle, path }),
    setStorageDocumentSource: (binding: StorageDocumentBinding, documentName: string) =>
      setStorageDocumentSource(context, binding, documentName),
    setPlannedFilePath: (path: string) => setPlannedFilePath(context, path),
    markDocumentSaved: () => markDocumentSaved(context),
    setNativeSourceVersion: context.nativeSource.associate,
    startWatchingCurrentFile: () => {
      void context.fileWatch.start()
    }
  }
}
