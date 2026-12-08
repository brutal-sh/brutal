<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { tv } from 'tailwind-variants'
import { computed, nextTick, onMounted, onScopeDispose, ref, useTemplateRef, watch } from 'vue'

import {
  createCanvasBrowserSession,
  placeCanvasBrowser,
  supportsCanvasBrowsers,
  type CanvasBrowserSession
} from '@/app/browser-preview/canvas/layers'
import type { CanvasBrowserSidebar } from '@/app/browser-preview/canvas/sessions'
import type { BrowserCaptureScope } from '@/app/browser-preview/capture'
import { confirmBrowserSiteClear } from '@/app/browser-preview/clear'
import type { BrowserPreviewSession } from '@/app/browser-preview/context'
import { createBrowserPreviewController } from '@/app/browser-preview/controller'
import { hasDockPreviewOverlay } from '@/app/browser-preview/dock'
import { useBlockedLocalHTMLNavigation } from '@/app/browser-preview/document-html'
import { browserImportTarget } from '@/app/browser-preview/dom/placement'
import { browserHistoryError } from '@/app/browser-preview/history/storage'
import {
  createBrowserPreviewNative,
  openBrowserExportExternally
} from '@/app/browser-preview/native'
import { browserElementAttachment } from '@/app/browser-preview/picker/chat'
import { browserCaptureTarget } from '@/app/browser-preview/placement'
import { browserViewportPreferenceError } from '@/app/browser-preview/preferences'
import {
  dockRestartDocumentKey,
  forgetDockRestart,
  registerDockRestartCheckpoint,
  savedDockRestart,
  trackDockRestartRetirement
} from '@/app/browser-preview/restart/storage'
import type { PreviewSearchEngine } from '@/app/browser-preview/schema'
import type { WorktreePreviewAttachment } from '@/app/browser-preview/worktrees/attach'
import { useActiveEditorStoreRef, useEditorStore } from '@/app/editor/active-store'
import { appPreferences } from '@/app/settings/preferences/store'
import { openExternalLink, toast } from '@/app/shell/ui'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppCollapsible from '@/components/ui/collapsible/AppCollapsible.vue'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import theme from '@/theme/browser-preview'

import BrowserPreviewLanding from './BrowserPreviewLanding.vue'
import BrowserPreviewSurface from './BrowserPreviewSurface.vue'
import BrowserPreviewToolbar from './BrowserPreviewToolbar.vue'
import BrowserPreviewPickerBreadcrumbs from './picker/BrowserPreviewPickerBreadcrumbs.vue'
import BrowserPreviewPickerStyles from './picker/BrowserPreviewPickerStyles.vue'
import { provideBrowserPicker } from './picker/use'
import { useBrowserHistory } from './useBrowserHistory'
import { useBrowserSurface } from './useBrowserSurface'
import { useBrowserViewport, useBrowserViewportSession } from './useBrowserViewport'
import WorktreePreviewDialog from './worktrees/WorktreePreviewDialog.vue'

const open = defineModel<boolean>('open', { default: false })
const codingMode = defineModel<boolean>('codingMode', { default: false })
const { session, canvasBrowser, compact } = defineProps<{
  session: BrowserPreviewSession
  canvasBrowser?: CanvasBrowserSidebar
  compact?: boolean
}>()
const store = useEditorStore()
const activeStore = useActiveEditorStoreRef()
const surfaceView = useTemplateRef<InstanceType<typeof BrowserPreviewSurface>>('surfaceView')
const surface = computed(() => surfaceView.value?.element ?? null)
const heightDragging = computed(() => surfaceView.value?.dragging ?? false)
const heightPreparing = computed(() => surfaceView.value?.preparing ?? false)
const viewportSession = canvasBrowser?.viewport ?? session
const clipHeight = ref<number | null>(viewportSession.clipHeight ?? null)
const toolbar = useTemplateRef<InstanceType<typeof BrowserPreviewToolbar>>('toolbar')
const pickerStyles = useTemplateRef<InstanceType<typeof BrowserPreviewPickerStyles>>('pickerStyles')
const ui = tv(theme)()
function focusAddress() {
  toolbar.value?.focusAddress()
}
async function navigate(engine?: PreviewSearchEngine) {
  if (!address.value.trim()) return
  await preview.navigate(engine)
}
let disposed = false
let clearingPage = false
const zoom = ref(viewportSession.zoom)
const allowedExport = (url: string) => (session.exportURLs.has(url) ? url : undefined)
function documentSource() {
  const source = store.getSourceIdentity()
  return supportsCanvasBrowsers &&
    open.value &&
    activeStore.value === store &&
    !store.getStorageBinding() &&
    source.path === store.getDocumentFilePath()
    ? source.path
    : null
}
function restartDocumentPath() {
  const source = store.getSourceIdentity()
  return supportsCanvasBrowsers &&
    !canvasBrowser &&
    !store.getStorageBinding() &&
    source.path === store.getDocumentFilePath()
    ? source.path
    : null
}
const bridge = createBrowserPreviewNative(
  () => {
    const current = viewport.surfaceViewport()
    return heightDragging.value || hasDockPreviewOverlay(current) ? null : current
  },
  undefined,
  allowedExport,
  documentSource,
  canvasBrowser,
  session.dockSession
)
const sidebarIsCurrent = () => open.value && (canvasBrowser?.isCurrent() ?? true)
const preview = createBrowserPreviewController(
  bridge.native,
  () => {
    const target = browserCaptureTarget(store)
    return { ...target, isCurrent: () => sidebarIsCurrent() && target.isCurrent() }
  },
  () => browserImportTarget(store, sidebarIsCurrent),
  allowedExport
)
const { address, preset, status, busy: actionBusy, error, importWarning, notice } = preview
function dismissImportWarning() {
  importWarning.value = null
  void nextTick(focusAddress)
}
watch(
  [documentSource, store.canvasBrowsers.generation],
  () => {
    bridge.invalidateDocumentHTML()
    if (preview.invalidateDocumentHTML() && !canvasBrowser) session.url = ''
  },
  { flush: 'sync' }
)
const viewport = useBrowserViewport({
  surface,
  open,
  preset,
  zoom,
  sidebar: canvasBrowser?.viewport
})
const { selectedDevice, nextDevice, setZoom, cycleDevice } = viewport
const {
  backdrop,
  backdropStyle,
  boundsError,
  syncSurface,
  prepareBackdrop,
  prepareDragBackdrop,
  disposeSurface
} = useBrowserSurface({
  bridge,
  surface,
  open,
  preset,
  zoom,
  status,
  error,
  dragging: heightDragging,
  preparingDrag: heightPreparing,
  viewport: viewport.surfaceViewport
})
const { openingHistory, openSuggestion } = useBrowserHistory({
  session,
  preview,
  isCurrent: () => !disposed && open.value,
  busy: () => busy.value
})
const worktreeDialog = ref(false)
const worktreeBusy = ref(false)
const worktreeError = ref('')
let preparingWorktree: CanvasBrowserSession | undefined

function disposePreparedWorktree() {
  const pending = preparingWorktree
  preparingWorktree = undefined
  worktreeBusy.value = false
  void pending?.dispose().catch((reason: unknown) => console.warn('[Worktree preview]', reason))
}

function setWorktreeDialog(visible: boolean) {
  if (visible && (disposed || !open.value || store.state.readOnly)) return
  worktreeDialog.value = visible
  worktreeError.value = ''
  if (!visible) disposePreparedWorktree()
}

watch(
  [
    open,
    store.canvasBrowsers.generation,
    () => store.state.currentPageId,
    () => store.state.readOnly
  ],
  () => setWorktreeDialog(false),
  { flush: 'sync' }
)

const navigationBusy = computed(
  () => actionBusy.value || openingHistory.value || heightPreparing.value || heightDragging.value
)
const busy = computed(() => navigationBusy.value || backdrop.pending.value)
watch([clipHeight, heightDragging, heightPreparing], () => {
  if (!heightDragging.value && !heightPreparing.value) viewportSession.clipHeight = clipHeight.value
})
watch([clipHeight, heightDragging], syncSurface, { flush: 'post' })
watch([open, codingMode], () => surfaceView.value?.cancel())
defineExpose({
  captureAddressFocus: () => toolbar.value?.captureAddressFocus(),
  async openPage(url: string) {
    // The bridge queues navigation behind any read-only backdrop capture.
    if (navigationBusy.value)
      throw new Error('Wait for the browser operation to finish, then export again.')
    address.value = url
    await navigate()
  }
})
const picker = provideBrowserPicker(
  bridge.picker,
  () => status.value?.url ?? '',
  () =>
    busy.value ||
    !status.value ||
    status.value.loading ||
    !!status.value.navigationFailed ||
    !!status.value.documentRelative,
  (action) => {
    if (action === 'import') void importPage()
    else if (action === 'capture') void capture()
    else void focusPickerControls(action === 'focus-styles')
  }
)
async function focusPickerControls(preferStyles: boolean) {
  await nextTick()
  if (disposed || !open.value || activeStore.value !== store) return
  if (preferStyles && pickerStyles.value?.focusSpacing()) return
  toolbar.value?.focusPicker()
}
const blockedLocalLink = ref(false)
if (supportsCanvasBrowsers) {
  useBlockedLocalHTMLNavigation((sessionId) => {
    if (open.value && sessionId === (canvasBrowser?.session.id ?? null))
      blockedLocalLink.value = true
  })
}
watch(
  () => status.value?.url,
  () => {
    blockedLocalLink.value = false
  }
)
const browserError = computed(
  () =>
    error.value ||
    (status.value?.navigationFailed ? 'Could not load this page. Reload to try again.' : '') ||
    picker.error.value ||
    browserHistoryError.value ||
    browserViewportPreferenceError.value ||
    boundsError.value
)
const browserFeedback = computed(
  () =>
    browserError.value ||
    (status.value?.captureAvailable === false && !status.value.documentRelative
      ? 'Capture requires macOS.'
      : '')
)
watch(notice, (message) => {
  if (message) toast.info(message)
})
async function importPage() {
  if (busy.value || status.value?.documentRelative || status.value?.navigationFailed) return
  const limit =
    clipHeight.value !== null && preset.value === 'desktop'
      ? viewport.surfaceViewport()?.viewport.height
      : undefined
  await preview.importPage(!!picker.state.value?.pick, limit)
  if (notice.value && picker.state.value?.pick) await picker.stop()
}
const canAttachElement = computed(
  () =>
    !disposed &&
    sidebarIsCurrent() &&
    activeStore.value === store &&
    !busy.value &&
    !store.state.readOnly &&
    !!status.value &&
    !status.value.loading
)
async function attachElementToChat() {
  const page = status.value?.url
  if (!page || !canAttachElement.value || !picker.state.value?.pick) return
  const result = await picker.readContext()
  if (!result || !canAttachElement.value || status.value?.url !== page) return

  const attachment = browserElementAttachment(result)
  if (!attachment) {
    toast.error('The element is no longer available. Select it again.')
    return
  }
  store.chatDraft.setBrowserElement(attachment.file, attachment.text)
  toast.info('Element added to chat.')
}
async function resetHeight() {
  if (busy.value) return
  clipHeight.value = null
  await nextTick()
  syncSurface()
}
async function capture(scope?: BrowserCaptureScope) {
  if (busy.value || store.state.readOnly || status.value?.navigationFailed) return
  await preview.capture(scope ?? (picker.state.value?.pick ? 'selected' : 'visible'))
  if (notice.value && picker.state.value?.pick) await picker.stop()
}
async function clearSiteData() {
  const url = status.value?.url
  if (!url || busy.value) return
  try {
    if ((await confirmBrowserSiteClear(url)) && !disposed && open.value) {
      backdrop.clear()
      await preview.clearSiteData(url)
    }
  } catch (reason) {
    if (!disposed) error.value = reason instanceof Error ? reason.message : String(reason)
  }
}
function placeOnCanvas() {
  if (canvasBrowser) {
    open.value = false
    return
  }
  const page = status.value
  if (!page || page.navigationFailed || busy.value || store.state.readOnly) return
  placeCanvasBrowser(store, page.url, page.title)
  open.value = false
}
async function attachWorktree({ root, url, script }: WorktreePreviewAttachment) {
  if (
    !supportsCanvasBrowsers ||
    !open.value ||
    !worktreeDialog.value ||
    store.state.readOnly ||
    preparingWorktree
  ) {
    return
  }
  const pending = createCanvasBrowserSession(url)
  preparingWorktree = pending
  worktreeBusy.value = true
  worktreeError.value = ''
  try {
    await pending.attachWorktree(root, script)
    if (pending !== preparingWorktree) return
    const id = placeCanvasBrowser(store, url, `Worktree preview · ${new URL(url).host}`)
    if (!id) throw new Error('Could not place the worktree preview on the canvas.')
    store.canvasBrowsers.adopt(id, url, pending)
    preparingWorktree = undefined
    setWorktreeDialog(false)
    open.value = false
  } catch (reason) {
    if (pending === preparingWorktree)
      worktreeError.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    if (pending === preparingWorktree) disposePreparedWorktree()
  }
}

async function openExternal(folder = false) {
  const url = status.value?.url
  if (!url) return
  try {
    if (url.startsWith('file:')) await openBrowserExportExternally(url, folder)
    else if (!folder) await openExternalLink(url)
  } catch (reason) {
    if (!disposed) error.value = reason instanceof Error ? reason.message : String(reason)
  }
}
watch(
  () => status.value?.loading,
  (loading) => {
    if (loading) picker.reset()
    if (loading) backdrop.clear()
  }
)
async function closePage() {
  clearingPage = true
  try {
    const key = dockRestartDocumentKey(restartDocumentPath())
    await preview.clearPage()
    if (!status.value && !error.value) {
      session.url = ''
      const document = await key
      if (document) forgetDockRestart(document)
    }
  } finally {
    clearingPage = false
  }
}
useBrowserViewportSession(viewportSession, preset, zoom, () => {
  backdrop.clear()
  syncSurface()
})
const { pause, resume } = useIntervalFn(preview.refresh, 1000, {
  immediate: false
})
const pageLoads =
  !canvasBrowser && supportsCanvasBrowsers
    ? bridge
        .listenForPageLoad(() => {
          if (!disposed && open.value) void preview.refresh()
        })
        .catch((reason: unknown) =>
          console.warn('[Browser preview] Could not listen for page completion', reason)
        )
    : undefined

watch(
  open,
  (visible) => {
    if (visible) resume()
    else {
      pause()
      backdrop.clear()
    }
    syncSurface()
  },
  { immediate: true }
)
watch(status, syncSurface)
watch(
  codingMode,
  async (expanded) => {
    await nextTick()
    if (disposed) return
    syncSurface()
    if (!expanded) return
    if (status.value) await preview.action('focus')
    else focusAddress()
  },
  { immediate: true }
)
watch(
  () => status.value?.url,
  () => backdrop.clear()
)
let unregisterRestartCheckpoint: (() => void) | undefined
onMounted(async () => {
  syncSurface()
  await session.closing
  if (disposed) return
  if (canvasBrowser) {
    await preview.refresh()
    if (!disposed && codingMode.value && status.value) await preview.action('focus')
    return
  }
  unregisterRestartCheckpoint = registerDockRestartCheckpoint(async () => {
    const document = await dockRestartDocumentKey(restartDocumentPath())
    if (document && !disposed) await bridge.checkpointRestart(document)
  })
  // In-process suspension already retains the native history. Reach disk only
  // when this saved document has no current-session dock address.
  if (!session.url) {
    const path = restartDocumentPath()
    const document = await dockRestartDocumentKey(path)
    if (disposed || path !== restartDocumentPath() || address.value.trim()) return
    if (!session.url) {
      const saved = document ? savedDockRestart(document) : undefined
      const current = saved?.entries[saved.index]
      if (!saved || !current) return
      bridge.restoreRestart(saved)
      session.url = current.url
    }
  }
  address.value = session.url
  await navigate()
  if (!disposed && codingMode.value && status.value) await preview.action('focus')
})
onScopeDispose(() => {
  disposed = true
  void pageLoads?.then((stop) => stop?.())
  unregisterRestartCheckpoint?.()
  setWorktreeDialog(false)
  disposeSurface()
  preview.dispose()
  if (canvasBrowser) {
    void bridge.dispose()
    return
  }
  const retainPage = !clearingPage && !status.value?.documentRelative
  session.url = retainPage ? (status.value?.url ?? session.url) : ''
  const path = clearingPage ? null : restartDocumentPath()
  const retirement = bridge.dispose(path ? dockRestartDocumentKey(path) : undefined)
  if (path) trackDockRestartRetirement(path, retirement)
  session.closing = retirement
    .then((snapshot) => {
      if (retainPage && snapshot && !snapshot.documentRelative) session.url = snapshot.url
      return undefined
    })
    .catch((reason: unknown) =>
      console.warn('[Browser preview] Could not retain or close page', reason)
    )
})
</script>

<template>
  <section
    v-show="open"
    aria-label="Browser preview"
    data-test-id="browser-preview-dock"
    data-editor-input-surface
    :class="ui.root()"
  >
    <BrowserPreviewToolbar
      ref="toolbar"
      v-model:address="address"
      v-model:coding-mode="codingMode"
      :compact="compact"
      :busy="busy"
      :status="status"
      :attached="!!canvasBrowser"
      :device="selectedDevice"
      :next-device="nextDevice"
      :selected="!!picker.state.value?.pick"
      :read-only="store.state.readOnly"
      :zoom="zoom"
      :prepare="prepareBackdrop"
      @navigate="navigate(appPreferences.browser.searchEngine)"
      @suggestion="openSuggestion"
      @action="preview.action"
      @external="openExternal"
      @place="placeOnCanvas"
      @worktree="setWorktreeDialog(true)"
      @cycle="cycleDevice"
      @clear-page="closePage"
      @import="importPage"
      @capture="capture"
      @zoom="setZoom"
      @clear="clearSiteData"
      @close="open = false"
    />
    <AppAlert
      v-if="importWarning"
      :heading="importWarning.heading"
      tone="warning"
      :ui="{ root: ui.feedback(), heading: ui.feedbackText() }"
    >
      <template #details>
        <AppCollapsible label="Details" :ui="{ trigger: 'text-inherit' }">
          <div class="mt-1 max-h-24 overflow-y-auto wrap-anywhere whitespace-pre-wrap">
            {{ importWarning.details }}
          </div>
          <template #actions>
            <IconButton label="Dismiss" size="sm" @click="dismissImportWarning">
              <icon-lucide-x class="size-3.5" />
            </IconButton>
          </template>
        </AppCollapsible>
      </template>
    </AppAlert>
    <AppAlert
      v-else-if="blockedLocalLink"
      heading="This link is outside the approved folder."
      tone="warning"
      :ui="{ root: ui.feedback(), heading: ui.feedbackText() }"
    >
      <template #details>Enter its path in the address bar to request access.</template>
      <template #actions>
        <IconButton label="Dismiss" size="sm" @click="blockedLocalLink = false">
          <icon-lucide-x class="size-3.5" />
        </IconButton>
      </template>
    </AppAlert>
    <AppAlert
      v-else-if="browserFeedback"
      :heading="browserFeedback"
      :tone="browserError ? 'error' : 'info'"
      :ui="{ root: ui.feedback(), heading: ui.feedbackText() }"
    />
    <BrowserPreviewPickerBreadcrumbs />
    <BrowserPreviewSurface
      ref="surfaceView"
      v-model:clip-height="clipHeight"
      v-model:error="error"
      :status="status"
      :preset="preset"
      :backdrop-source="backdrop.src.value"
      :backdrop-style="backdropStyle"
      :disabled="actionBusy || openingHistory || !open"
      :prepare="prepareDragBackdrop"
      @reset="resetHeight"
    >
      <BrowserPreviewLanding
        v-if="!status && !canvasBrowser"
        :busy="busy"
        @navigate="openSuggestion"
        @focus-address="focusAddress"
      />
    </BrowserPreviewSurface>
    <span v-if="status" class="sr-only" aria-live="polite"
      >{{ status.width }} × {{ status.height }}</span
    >
    <BrowserPreviewPickerStyles
      ref="pickerStyles"
      :can-attach="canAttachElement"
      @attach="attachElementToChat"
    />
    <WorktreePreviewDialog
      v-if="supportsCanvasBrowsers && !canvasBrowser"
      :open="worktreeDialog"
      :busy="worktreeBusy"
      :error="worktreeError"
      @update:open="setWorktreeDialog"
      @attach="attachWorktree"
    />
  </section>
</template>
