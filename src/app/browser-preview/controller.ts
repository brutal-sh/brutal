import { ref, shallowRef, type Ref, type ShallowRef } from 'vue'

import type { BrowserCapture, BrowserCaptureScope } from './capture'
import { clipBrowserPage } from './clip'
import type { BrowserImportTarget } from './dom/placement'
import { UnsupportedBrowserImportError } from './dom/schema'
import type { BrowserPreviewNative } from './native'
import { PREVIEW_PRESETS, previewInputURL, previewURL } from './schema'
import type { PreviewAction, PreviewSearchEngine, PreviewStatus } from './schema'

export interface CaptureTarget {
  /** Bound to the selected document and page; false after switching, replacing or closing it. */
  isCurrent(): boolean
  place(capture: BrowserCapture): Promise<void>
}

interface ControllerState {
  native: BrowserPreviewNative
  captureTarget: () => CaptureTarget
  importTarget?: () => BrowserImportTarget
  exportURL?: (input: string) => string | undefined
  address: Ref<string>
  preset: Ref<string>
  status: ShallowRef<PreviewStatus | null>
  busy: Ref<boolean>
  error: Ref<string>
  importWarning: ShallowRef<UnsupportedBrowserImportError | null>
  notice: Ref<string>
  disposed: boolean
  refreshPending: boolean
  revision: number
}

export function createBrowserPreviewController(
  native: BrowserPreviewNative,
  captureTarget: () => CaptureTarget,
  importTarget?: () => BrowserImportTarget,
  exportURL?: (input: string) => string | undefined
) {
  const state = createState(native, captureTarget, importTarget, exportURL)
  return {
    address: state.address,
    preset: state.preset,
    status: state.status,
    busy: state.busy,
    error: state.error,
    importWarning: state.importWarning,
    notice: state.notice,
    refresh: () => refresh(state),
    clearSiteData: (url: string) =>
      run(state, async () => {
        await native.clearSiteData(url)
        if (isActive(state)) state.status.value = await native.status()
      }),
    navigate: (engine?: PreviewSearchEngine) => run(state, () => navigate(state, engine)),
    clearPage: () => run(state, () => clearPage(state)),
    action: (action: PreviewAction) =>
      run(state, async () => {
        await native.action(action)
        if (isActive(state)) state.status.value = await native.status()
      }),
    resize: () => run(state, () => resize(state)),
    capture: (scope: BrowserCaptureScope = 'visible') =>
      run(state, () => capturePage(state, scope)),
    importPage: (selected = false, clipHeight?: number) =>
      run(state, () => importPage(state, selected, clipHeight)),
    invalidateDocumentHTML: () => {
      if (!state.status.value?.documentRelative) return false
      state.revision++
      state.status.value = null
      state.address.value = ''
      return true
    },
    dispose: () => {
      state.disposed = true
    }
  }
}

function createState(
  native: BrowserPreviewNative,
  captureTarget: () => CaptureTarget,
  importTarget?: () => BrowserImportTarget,
  exportURL?: (input: string) => string | undefined
): ControllerState {
  return {
    native,
    captureTarget,
    importTarget,
    exportURL,
    address: ref(''),
    preset: ref('desktop'),
    status: shallowRef<PreviewStatus | null>(null),
    busy: ref(false),
    error: ref(''),
    importWarning: shallowRef<UnsupportedBrowserImportError | null>(null),
    notice: ref(''),
    disposed: false,
    refreshPending: false,
    revision: 0
  }
}

function isActive(state: ControllerState) {
  return !state.disposed
}

function selectedPreset(state: ControllerState) {
  return PREVIEW_PRESETS.find((item) => item.value === state.preset.value) ?? PREVIEW_PRESETS[0]
}

async function run(state: ControllerState, operation: () => Promise<void>) {
  if (state.busy.value || !isActive(state)) return
  state.revision++
  state.busy.value = true
  state.error.value = ''
  state.importWarning.value = null
  state.notice.value = ''
  try {
    await operation()
  } catch (reason) {
    if (!isActive(state)) return
    if (reason instanceof UnsupportedBrowserImportError) state.importWarning.value = reason
    else state.error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    state.busy.value = false
    if (state.refreshPending) {
      state.refreshPending = false
      await refresh(state)
    }
  }
}

async function refresh(state: ControllerState) {
  if (!isActive(state)) return
  if (state.busy.value) {
    // Native completion can arrive while the initiating action is still reading status.
    state.refreshPending = true
    return
  }
  const startedAt = ++state.revision
  try {
    const result = await state.native.status()
    if (isActive(state) && startedAt === state.revision) state.status.value = result
  } catch (reason) {
    // Polling keeps the user's action feedback, but failures remain visible in diagnostics.
    console.warn('[Browser preview] Could not refresh status', reason)
  }
}

async function navigate(state: ControllerState, engine?: PreviewSearchEngine) {
  const input = state.address.value
  const address = input.trim()
  if (!address) return
  const local = address.startsWith('./') || address.startsWith('../')
  const previous = state.status.value
  const authorizedExport = state.exportURL?.(input)
  let result: PreviewStatus | null | undefined
  try {
    result = local
      ? await state.native.openDocumentHTML?.(address)
      : await state.native.open(
          engine
            ? previewInputURL(input, engine, authorizedExport)
            : previewURL(input, authorizedExport),
          selectedPreset(state)
        )
    if (result === undefined) throw new Error('Local HTML preview is unavailable.')
    if (isActive(state) && result) state.status.value = result
  } finally {
    if (
      !result &&
      local &&
      previous?.documentRelative &&
      isActive(state) &&
      state.status.value?.url === previous.url &&
      state.address.value === input
    ) {
      state.address.value = previous.url
    }
  }
}

async function clearPage(state: ControllerState) {
  await state.native.action('close')
  if (isActive(state)) {
    state.status.value = null
    state.address.value = ''
  }
}

async function resize(state: ControllerState) {
  if (!state.status.value) return
  await state.native.resize(selectedPreset(state))
  if (isActive(state)) state.status.value = await state.native.status()
}

async function capturePage(state: ControllerState, scope: BrowserCaptureScope) {
  const target = state.captureTarget()
  if (!target.isCurrent()) throw new Error('Select this document before capturing.')
  const current = await state.native.status()
  if (!current) throw new Error('Open a page in the preview first.')
  if (!current.captureAvailable) throw new Error('Browser capture is currently available on macOS.')
  const captured = await state.native.capture(current.url, scope)
  if (!isActive(state) || !target.isCurrent()) {
    throw new Error('The document or page changed. Capture again into the selected design.')
  }
  await target.place(captured)
  if (isActive(state))
    state.notice.value = 'Capture added to this design. You can undo it in the editor.'
}

async function importPage(state: ControllerState, selected: boolean, clipHeight?: number) {
  if (!state.importTarget) throw new Error('Editable browser import is unavailable.')
  const target = state.importTarget()
  if (!target.isCurrent()) throw new Error('Select this document before importing.')
  const current = await state.native.status()
  if (!current) throw new Error('Open a page in the preview first.')
  const page = await state.native.extract(current.url, selected)
  if (!isActive(state) || !target.isCurrent())
    throw new Error('The document or selection changed. Import again.')
  await target.place(
    selected ? page : clipBrowserPage(page, clipHeight),
    () => isActive(state) && target.isCurrent()
  )
  if (isActive(state)) {
    const images = page.nodes.filter((node) => node.rasterized !== undefined).length
    state.notice.value = images
      ? `Page added with ${images} captured image ${images === 1 ? 'layer' : 'layers'} alongside editable layers. You can undo it in the editor.`
      : 'Editable page added at its captured width. You can undo it in the editor.'
  }
}
