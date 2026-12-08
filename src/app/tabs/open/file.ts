import { filename } from 'pathe/utils'

import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'
import type { ReadDocumentInput } from '@open-pencil/core/io'

import { documentAssetReader } from '@/app/document/io/assets'
import { yieldToDocumentTask, yieldToUI } from '@/app/document/io/browser'
import { WRITABLE_DOCUMENT_NAME } from '@/app/document/io/names'
import { nativeArtworkFormat, openNativeArtwork } from '@/app/document/io/native-artwork'
import { notifyUnavailablePenAssets } from '@/app/document/io/pen-asset-notices'
import type { DocumentSourceIdentity } from '@/app/document/io/types'
import { appIcons } from '@/app/editor/icons/provider'
import type { EditorPreparationHandle as DocumentLoadSession } from '@/app/editor/preparation/types'
import type { EditorStore } from '@/app/editor/session'
import { notificationMessages } from '@/app/i18n/notifications'
import { abortPending } from '@/app/runtime/deferred'
import { toast } from '@/app/shell/ui'
import { forgetClosedDocument, type DocumentView } from '@/app/tabs/closed'
import { getTabForStore, switchTab, tabsRef } from '@/app/tabs/lifecycle'
import { fileOpenCoordinator } from '@/app/tabs/open/coordinator'
import { cacheOpenedFigCover, watchOpenedFigCover } from '@/app/tabs/open/cover'
import { findTabByFileIdentity } from '@/app/tabs/open/identity'
import { readFigForTab, showImportedGraph } from '@/app/tabs/open/imported'
import { findRetainedRecovery, showRecoverySnapshot } from '@/app/tabs/open/recovery'
import { failPreparation, reusableTabStore, releaseOpeningTab } from '@/app/tabs/open/session'
import { isTauri } from '@/app/tauri/env'

const io = new IORegistry(BUILTIN_IO_FORMATS)

type DesignFile = File | { name: string; data: Uint8Array<ArrayBuffer> }
type DesignFileRead = (signal: AbortSignal) => Promise<{ file: DesignFile; nativeHash?: string }>

type FileOpeningInput = {
  name: string
  handle?: FileSystemFileHandle
  path?: string
  read: DesignFileRead
  view?: DocumentView
}

function isDOMImportFile(name: string): boolean {
  return /\.(html?|xhtml)$/i.test(name)
}

function asFile(file: DesignFile): File {
  return file instanceof File ? file : new File([file.data], file.name)
}

function cacheFigCover(path: string, store: EditorStore) {
  void cacheOpenedFigCover(path, store).catch((error) => {
    console.warn('[Recent files] Failed to cache the thumbnail', error)
  })
}

function createFileOpening(name: string, identity: DocumentSourceIdentity) {
  const opening = reusableTabStore()
  const { store } = opening
  const load = store.preparationController.begin({
    kind: isDOMImportFile(name) ? 'dom-import' : 'document-open',
    subject: name
  })
  return {
    kind: 'owner' as const,
    ...fileOpenCoordinator.reserve(store, identity),
    store,
    opening,
    load
  }
}

type FileOpening = ReturnType<typeof createFileOpening>

async function decideFileOpening(input: FileOpeningInput, identity: DocumentSourceIdentity) {
  const pending = await fileOpenCoordinator.findPending(identity)
  if (pending) {
    const tab = getTabForStore(pending.store)
    if (tab) switchTab(tab.id)
    return { kind: 'pending' as const, completion: pending.completion, store: pending.store }
  }
  const existing = await findTabByFileIdentity(tabsRef.value, identity)
  if (existing) {
    switchTab(existing.id)
    if (input.path?.toLowerCase().endsWith('.fig')) {
      watchOpenedFigCover(input.path, existing.store)
      cacheFigCover(input.path, existing.store)
    }
    return { kind: 'existing' as const, store: existing.store }
  }
  return createFileOpening(input.name, identity)
}

async function readFileGraph(
  file: DesignFile,
  path: string | undefined,
  load: DocumentLoadSession
) {
  await yieldToUI()
  load.signal.throwIfAborted()
  load.update({ phase: 'reading', detail: file.name })
  const lowerName = file.name.toLowerCase()
  const isFig = lowerName.endsWith('.fig')
  if (isFig || lowerName.endsWith('.jam')) {
    load.update({ phase: 'decoding', detail: file.name })
    return {
      imported: await readFigForTab(asFile(file), load.signal),
      sourceFormat: isFig ? 'fig' : 'jam',
      importWarnings: undefined,
      photoshop: undefined,
      isFig
    }
  }
  const artwork = nativeArtworkFormat(file.name)
  if (artwork) {
    load.update({ phase: 'decoding', detail: file.name })
    const { graph, photoshop } = await openNativeArtwork(asFile(file), artwork, load.signal)
    return {
      imported: graph,
      sourceFormat: artwork,
      importWarnings: undefined,
      photoshop,
      isFig
    }
  }
  const mimeType = file instanceof File ? file.type || undefined : undefined
  const maxBytes = io.findReader(file.name, mimeType)?.maxReadBytes
  const size = file instanceof File ? file.size : file.data.byteLength
  if (maxBytes !== undefined && size > maxBytes) throw new Error('File exceeds its size limit.')
  const input: ReadDocumentInput = {
    name: file.name,
    mimeType,
    data: file instanceof File ? new Uint8Array(await file.arrayBuffer()) : file.data,
    readAsset: documentAssetReader(path),
    preserveMissingPenLibraries: Boolean(path && isTauri() && lowerName.endsWith('.pen')),
    signal: load.signal,
    releaseInputBytes() {
      const empty = new Uint8Array(0)
      input.data = empty
      // The native read result also owns a reference to the original bytes.
      if (!(file instanceof File)) file.data = empty
    }
  }
  load.signal.throwIfAborted()
  load.update({ phase: 'decoding', detail: file.name })
  const result = await io.readDocument(input, { icons: appIcons, yieldToHost: yieldToDocumentTask })
  load.signal.throwIfAborted()
  return {
    imported: result.graph,
    sourceFormat: result.sourceFormat,
    importWarnings: result.importWarnings,
    photoshop: undefined,
    isFig
  }
}

async function loadFileOpening(
  { name, handle, path, read, view }: FileOpeningInput,
  owner: FileOpening
) {
  const { completion, pendingOpen, store, opening, load } = owner
  let succeeded = false
  let restoresBackup = false
  let failureCode: 'read-failed' | 'decode-failed' = 'read-failed'
  try {
    load.signal.throwIfAborted()
    const { file, nativeHash } = await abortPending(read(load.signal), load.signal)
    load.signal.throwIfAborted()
    failureCode = 'decode-failed'
    if (isDOMImportFile(name)) {
      await store.openDOMFile(asFile(file), { handle, path, preparation: load })
      completion.resolve(undefined)
      succeeded = true
      return store
    }
    if (WRITABLE_DOCUMENT_NAME.test(file.name)) {
      const backup = await findRetainedRecovery(pendingOpen.identity)
      if (backup) {
        restoresBackup = true
        await showRecoverySnapshot(store, load, backup, view)
        completion.resolve(undefined)
        succeeded = true
        return store
      }
    }
    const { imported, sourceFormat, importWarnings, photoshop, isFig } = await readFileGraph(
      file,
      path,
      load
    )
    await showImportedGraph(
      store,
      imported,
      () => {
        store.state.documentName = filename(name) ?? name
        store.setDocumentSource(name, sourceFormat, handle, path)
        if (nativeHash && path) store.setNativeSourceVersion(path, nativeHash)
        if (isFig && path) watchOpenedFigCover(path, store)
      },
      load,
      view
    )
    if (isFig && path) cacheFigCover(path, store)
    if (sourceFormat === 'pen') notifyUnavailablePenAssets(imported, Boolean(path) && isTauri())
    if (sourceFormat === 'pdf' || sourceFormat === 'ai') {
      toast.info(notificationMessages.get().pdfArtworkImported)
    }
    if (photoshop) {
      const messages = notificationMessages.get()
      if (photoshop.mode === 'layers') toast.info(messages.photoshopLayersImported)
      else toast.info(messages.photoshopArtworkImported({ reason: photoshop.reason }))
    }
    if (sourceFormat === 'svg') toast.info(notificationMessages.get().svgImported)
    if (sourceFormat === 'sketch') {
      const messages = notificationMessages.get()
      if (importWarnings?.length)
        toast.warning(messages.sketchImportPartial({ features: importWarnings.join(', ') }))
      else toast.info(messages.sketchImported)
    }
    completion.resolve(undefined)
    succeeded = true
    return store
  } catch (error) {
    failPreparation(load, failureCode, error)
    completion.reject(error)
    await releaseOpeningTab(opening, { keepRecovery: restoresBackup })
    throw error
  } finally {
    if (succeeded) {
      forgetClosedDocument(store.getDocumentFilePath())
      load.complete()
    }
    fileOpenCoordinator.remove(pendingOpen)
  }
}

export function openFileInNewTab(
  file: File,
  handle?: FileSystemFileHandle,
  path?: string,
  nativeHash?: string
): Promise<EditorStore> {
  return openFile({
    name: file.name,
    handle,
    path,
    read: () => Promise.resolve({ file, nativeHash })
  })
}

export function openNativeFileInNewTab(
  name: string,
  path: string,
  read: DesignFileRead,
  view?: DocumentView
): Promise<EditorStore> {
  return openFile({ name, path, read, view })
}

async function openFile(input: FileOpeningInput): Promise<EditorStore> {
  const identity: DocumentSourceIdentity = {
    handle: input.handle ?? null,
    path: input.path ?? null
  }
  const decision = await fileOpenCoordinator.decide(() => decideFileOpening(input, identity))
  if (decision.kind === 'existing') return decision.store
  if (decision.kind === 'pending') {
    await decision.completion
    return decision.store
  }
  return loadFileOpening(input, decision)
}
