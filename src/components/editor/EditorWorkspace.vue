<script setup lang="ts">
import { useDocumentVisibility, useElementSize, useLocalStorage } from '@vueuse/core'
import { SplitterGroup, SplitterPanel, SplitterResizeHandle, ToolbarButton } from 'reka-ui'
import { tv } from 'tailwind-variants'
import { computed, nextTick, onScopeDispose, provide, ref, useTemplateRef, watch } from 'vue'

import { IS_TAURI } from '@open-pencil/core/constants'
import { formatShortcut } from '@open-pencil/vue/editor/commands'
import { useViewportKind } from '@open-pencil/vue/editor/viewport-kind'
import { useI18n } from '@open-pencil/vue/i18n'

import { useAIChat } from '@/app/ai/chat/use'
import { supportsCanvasBrowsers } from '@/app/browser-preview/canvas/layers'
import {
  browserPreviewPage,
  openBrowserExportKey,
  openCanvasBrowserSidebarKey,
  openChatWebLinkKey,
  toggleBrowserPreviewKey,
  type BrowserPreviewSession
} from '@/app/browser-preview/context'
import { useBlockedLocalHTMLNavigation } from '@/app/browser-preview/document-html'
import { authorizeBrowserExport, forgetBrowserPreview } from '@/app/browser-preview/native'
import { browserViewportPreferences } from '@/app/browser-preview/preferences'
import { isVersionHistoryOpen } from '@/app/cloud/integration'
import { provideTabEditorStore } from '@/app/editor/active-store'
import { openVariablesDialog } from '@/app/editor/tokens/dialog'
import { consumeHomeBrowserRequest } from '@/app/home/creation'
import { appRuntimeConfig } from '@/app/runtime/config'
import { loadSidebarWidth, saveSidebarWidth, SIDEBAR_WIDTH } from '@/app/shell/layout-storage'
import { appMenuShortcut } from '@/app/shell/menu/shortcut'
import { toast } from '@/app/shell/ui'
import type { Tab } from '@/app/tabs'
import BrowserPreviewControl from '@/components/browser-preview/BrowserPreviewControl.vue'
import BrowserPreviewPopupDialog from '@/components/browser-preview/BrowserPreviewPopupDialog.vue'
import CanvasSplitRoot from '@/components/canvas/CanvasSplitRoot.vue'
import ChatWebLinkDialog from '@/components/chat/reference/ChatWebLinkDialog.vue'
import CollabPanel from '@/components/collab-panel/CollabPanel.vue'
import ActiveRoomOverlay from '@/components/collab-room/ActiveRoomOverlay.vue'
import { useRoomActions } from '@/components/collab-room/useRoomActions'
import CommentDeleteDialog from '@/components/comments/CommentDeleteDialog.vue'
import CanvasZoomControls from '@/components/editor/CanvasZoomControls.vue'
import FindLayersControl from '@/components/editor/FindLayersControl.vue'
import WorkspaceSidebar from '@/components/editor/WorkspaceSidebar.vue'
import EditorCanvas from '@/components/EditorCanvas.vue'
import MobileDrawer from '@/components/MobileDrawer.vue'
import MobileHud from '@/components/MobileHud/MobileHud.vue'
import PresentationControl from '@/components/presentation/PresentationControl.vue'
import PropertiesPanel from '@/components/PropertiesPanel.vue'
import StatusesDialog from '@/components/statuses/StatusesDialog.vue'
import EditorToolbar from '@/components/toolbar/EditorToolbar.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import VariablesDialog from '@/components/variables/VariablesDialog.vue'
import splitterTheme from '@/theme/splitter'

import WorkspacePill from './WorkspacePill.vue'

const MIN_CANVAS_WIDTH_FOR_AUTO_INSPECTOR = 540

const emit = defineEmits<{
  openCommandPalette: []
  headerWidth: [width: number]
}>()
const showChrome = appRuntimeConfig.showChrome
/**
 * The document tab this workspace edits. WorkspaceView keys the workspace by tab, so the tab and
 * its store are fixed for its lifetime, and its editor UI stays bound to that document rather
 * than following the active tab to the next document when this one closes.
 */
const { tab, headerActions } = defineProps<{ tab: Tab; headerActions: HTMLElement | null }>()
const store = tab.store
provideTabEditorStore(store)
watch(
  useDocumentVisibility(),
  (visibility) => store.preparationController.setPresentationVisible(visibility === 'visible'),
  { immediate: true, flush: 'sync' }
)
const { isMobile } = useViewportKind()
let sidebarWidth = loadSidebarWidth()
const inspectorVisibilityOverride = ref<boolean>()
const inspectorCollapsed = ref(false)
const standaloneBrowserOpen = ref(consumeHomeBrowserRequest(store))
const { sidebar: canvasBrowserSidebar } = store.canvasBrowsers
if (IS_TAURI) {
  useBlockedLocalHTMLNavigation((sessionId) => {
    if (sessionId && sessionId !== canvasBrowserSidebar.value?.session.id)
      toast.warning('This link is outside the approved folder.')
  })
}
const browserOpen = computed({
  get: () => standaloneBrowserOpen.value || !!canvasBrowserSidebar.value,
  set: (visible) => {
    if (!visible && canvasBrowserSidebar.value) {
      const { id } = canvasBrowserSidebar.value
      store.canvasBrowsers.closeSidebar()
      if (store.graph.getNode(id)?.parentId === store.state.currentPageId) store.select([id])
      void nextTick(() => {
        if (browserOpen.value) return
        canvasHost.value
          ?.querySelector<HTMLCanvasElement>('[data-test-id="canvas-element"]')
          ?.focus({ preventScroll: true })
      })
    } else standaloneBrowserOpen.value = visible
  }
})
function openStandaloneBrowser() {
  store.canvasBrowsers.closeSidebar()
  standaloneBrowserOpen.value = true
}
provide(openCanvasBrowserSidebarKey, (id) => {
  if (
    !isMobile.value &&
    store.graph.getNode(id)?.parentId === store.state.currentPageId &&
    store.canvasBrowsers.openSidebar(id)
  ) {
    standaloneBrowserOpen.value = false
  }
})
watch(
  [isMobile, () => store.state.currentPageId, () => store.state.showUI, () => store.state.play],
  store.canvasBrowsers.closeSidebar,
  { flush: 'sync' }
)
watch(
  () => store.state.sceneVersion,
  () => {
    if (!canvasBrowserSidebar.value) return
    const node = store.graph.getNode(canvasBrowserSidebar.value.id)
    if (!node?.visible || node.parentId !== store.state.currentPageId)
      store.canvasBrowsers.closeSidebar()
  }
)
// The native child is torn down on tab switches. Only remote pages can outlive
// this workspace; an exported file must be authorized again after switching tabs.
const browserPage = browserPreviewPage(store)
if (supportsCanvasBrowsers) browserPage.forgetNative = () => forgetBrowserPreview(browserPage.id)
let localBrowserURL = ''
const browserSession: BrowserPreviewSession = {
  get url() {
    return localBrowserURL || browserPage.url
  },
  set url(value) {
    localBrowserURL = value.startsWith('file:') ? value : ''
    browserPage.url = /^https?:\/\//i.test(value) ? value : ''
  },
  get closing() {
    return browserPage.closing
  },
  set closing(value) {
    browserPage.closing = value
  },
  preset: browserViewportPreferences.value.preset,
  zoom: browserViewportPreferences.value.zoom,
  exportURLs: new Set<string>(),
  dockSession: () => (supportsCanvasBrowsers && !browserPage.retired ? browserPage.id : undefined)
}
const codingMode = useLocalStorage('open-pen:browser-coding-mode', false)
const splitBrowser = computed(() => browserOpen.value && !isMobile.value && !codingMode.value)
const expandedBrowser = computed(() => browserOpen.value && !isMobile.value && codingMode.value)
provide(toggleBrowserPreviewKey, () => {
  browserOpen.value = !browserOpen.value
})
const browserControl = useTemplateRef<InstanceType<typeof BrowserPreviewControl>>('browserControl')
let workspaceDisposed = false
onScopeDispose(() => {
  workspaceDisposed = true
  store.canvasBrowsers.closeSidebar()
  store.canvasBrowsers.presentedIds.value = []
})
provide(openBrowserExportKey, async (path) => {
  const url = await authorizeBrowserExport(path)
  if (workspaceDisposed) return
  browserSession.exportURLs.add(url)
  await openWebLinkInSidebar(url)
})
const chatWebLink = useTemplateRef<InstanceType<typeof ChatWebLinkDialog>>('chatWebLink')
provide(openChatWebLinkKey, (url, link) => chatWebLink.value?.show(url, link) ?? false)

async function openWebLinkInSidebar(url: string) {
  if (standaloneBrowserOpen.value && browserControl.value) {
    await browserControl.value.openPage(url)
  } else {
    browserSession.url = url
    openStandaloneBrowser()
  }
}
const canvasHost = useTemplateRef<HTMLElement>('canvasHost')
const { width: canvasWidth } = useElementSize(canvasHost)
const floatingComposer = useTemplateRef<HTMLElement>('floatingComposer')
const { height: floatingComposerHeight } = useElementSize(floatingComposer)
const sidebar = useTemplateRef<InstanceType<typeof SplitterPanel>>('sidebar')
const browserPane = useTemplateRef<InstanceType<typeof SplitterPanel>>('browserPane')
const browserTarget = useTemplateRef<HTMLElement>('browserTarget')
const expandedBrowserTarget = useTemplateRef<HTMLElement>('expandedBrowserTarget')
const compactBrowserTarget = useTemplateRef<HTMLElement>('compactBrowserTarget')
const browserHost = computed(() => {
  if (isMobile.value) return compactBrowserTarget.value
  return expandedBrowser.value ? expandedBrowserTarget.value : browserTarget.value
})
let restoreBrowserAddressFocus: (() => Promise<void>) | undefined
watch(
  browserHost,
  async (host) => {
    restoreBrowserAddressFocus ??= browserControl.value?.captureAddressFocus()
    if (!host || !restoreBrowserAddressFocus) return
    // The target briefly disappears as the compact and split layouts replace one another.
    await nextTick()
    if (browserHost.value !== host) return
    const restore = restoreBrowserAddressFocus
    restoreBrowserAddressFocus = undefined
    await restore?.()
  },
  { flush: 'sync' }
)
let browserWidth = 32
let layoutRevision = 0
watch(
  splitBrowser,
  async (visible) => {
    const left = sidebar.value?.getSize() ?? sidebarWidth
    const leftElement: unknown = sidebar.value?.$el
    const width = leftElement instanceof HTMLElement ? leftElement.getBoundingClientRect().width : 0
    if (!visible && browserPane.value) browserWidth = browserPane.value.getSize()
    const revision = ++layoutRevision
    await nextTick()
    if (revision !== layoutRevision) return
    sidebar.value?.resize(left)
    if (visible) browserPane.value?.resize(browserWidth)
    await nextTick()
    if (revision !== layoutRevision || !(leftElement instanceof HTMLElement) || !sidebar.value)
      return
    const currentWidth = leftElement.getBoundingClientRect().width
    // Splitter borders and margins change the available flex width.
    if (width > 0 && currentWidth > 0)
      sidebar.value.resize((sidebar.value.getSize() * width) / currentWidth)
  },
  { immediate: true }
)
function focusedComposerInput() {
  const input = document.activeElement
  if (!(input instanceof HTMLElement) || input.dataset.slot !== 'chat-composer-input') return
  const sidebarElement: unknown = sidebar.value?.$el
  if (
    floatingComposer.value?.contains(input) ||
    (sidebarElement instanceof HTMLElement && sidebarElement.contains(input))
  ) {
    return input
  }
}

function preserveComposerFocus(event: MouseEvent) {
  if (event.button === 0 && focusedComposerInput()) event.preventDefault()
}

async function toggleSidebar() {
  const input = focusedComposerInput()
  const selection = input ? document.getSelection() : null
  const anchor = selection?.anchorNode
  const focus = selection?.focusNode
  const anchorOffset = selection?.anchorOffset ?? 0
  const focusOffset = selection?.focusOffset ?? 0
  if (sidebar.value?.isCollapsed) sidebar.value.expand()
  else sidebar.value?.collapse()
  if (!input) return
  // Moving the field can reset focus and the browser's text selection.
  await nextTick()
  if (!input.isConnected) return
  if (document.activeElement === document.body) input.focus({ preventScroll: true })
  if (
    document.activeElement === input &&
    anchor &&
    focus &&
    input.contains(anchor) &&
    input.contains(focus)
  ) {
    selection?.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset)
  }
}
const { activeTab, advancedProperties } = useAIChat()
const commenting = computed(() => store.state.activeTool === 'COMMENT')
const historyOpen = computed(() => isVersionHistoryOpen(store))
const autoShowInspector = computed(
  () =>
    commenting.value ||
    historyOpen.value ||
    advancedProperties.value ||
    (store.state.selectedIds.size > 0 &&
      (!splitBrowser.value || canvasWidth.value >= MIN_CANVAS_WIDTH_FOR_AUTO_INSPECTOR)) ||
    activeTab.value === 'code' ||
    activeTab.value === 'lint'
)
const inspectorVisible = computed(
  () => inspectorVisibilityOverride.value ?? autoShowInspector.value
)
function toggleInspector() {
  const visible = !inspectorVisible.value
  inspectorVisibilityOverride.value = visible === autoShowInspector.value ? undefined : visible
}
watch([activeTab, advancedProperties, commenting, historyOpen], () => {
  if (inspectorVisibilityOverride.value === false) inspectorVisibilityOverride.value = undefined
})
const compactInspectorCollapsed = computed(
  () =>
    inspectorCollapsed.value &&
    !historyOpen.value &&
    !advancedProperties.value &&
    (activeTab.value === 'design' || activeTab.value === 'ai') &&
    store.state.selectedIds.size > 0 &&
    store.state.activeTool !== 'FRAME' &&
    store.state.activeTool !== 'COMMENT'
)
function rememberLayout(layout: number[]) {
  // The sidebar is reported in pixels and the browser pane is reported as a percentage.
  emit('headerWidth', 100 - (layout[2] ?? 0))
  if (sidebar.value) {
    sidebarWidth = sidebar.value.getSize()
    if (layout.length === 2) saveSidebarWidth(sidebarWidth)
  }
}
const horizontalSplitterStyles = tv(splitterTheme)({ direction: 'horizontal' })
/** One canvas previewing takes the whole window, in the canvas-only layout; split view keeps panels. */
const playingAlone = computed(() => store.state.play !== null && store.visiblePaneCount.value <= 1)
const { editor } = useI18n()
// Until a room's document arrives there is nothing to edit, so its screen replaces the editor.
const { pending: roomPending } = useRoomActions()
// Compact and desktop layouts can replace the canvas without leaving the document.
watch(
  () => store.state.showUI && store.state.play === null && !roomPending.value,
  (canPresentBrowsers) => {
    if (!canPresentBrowsers) {
      store.canvasBrowsers.closeSidebar()
      store.canvasBrowsers.presentedIds.value = []
    }
  }
)
</script>

<template>
  <div v-if="roomPending" :key="'room-' + tab.id" class="relative flex flex-1 overflow-hidden">
    <ActiveRoomOverlay />
  </div>

  <SplitterGroup
    v-slot="{ layout }"
    v-else-if="!isMobile && showChrome && store.state.showUI && !playingAlone"
    :key="tab.id"
    direction="horizontal"
    class="relative min-h-0 flex-1 overflow-hidden p-2"
    @layout="rememberLayout"
  >
    <!-- Keep fractional panel sizes instead of Reka's three-significant-digit flex rounding. -->
    <SplitterPanel
      id="layers"
      :style="{ flexGrow: layout[0] }"
      size-unit="px"
      ref="sidebar"
      :collapsible="true"
      :collapsed-size="0"
      :inert="layout[0] === 0"
      :default-size="sidebarWidth"
      :min-size="SIDEBAR_WIDTH.min"
      :max-size="SIDEBAR_WIDTH.max"
      class="flex min-w-0 pt-(--workspace-header-inset)"
    >
      <WorkspaceSidebar
        :composer-target="layout[0] === 0 ? floatingComposer : null"
        @show-chat="sidebar?.expand()"
      />
    </SplitterPanel>
    <SplitterResizeHandle
      data-test-id="left-splitter-handle"
      :class="horizontalSplitterStyles.handle()"
    >
      <div class="h-full w-2" />
    </SplitterResizeHandle>
    <SplitterPanel
      id="canvas"
      :style="{ flexGrow: layout[1] }"
      :min-size="30"
      class="isolate flex overflow-visible!"
    >
      <div
        ref="canvasHost"
        class="group/canvas @container/canvas relative flex min-w-0 flex-1"
        :data-stack-inspector="
          layout[0] === 0 &&
          inspectorVisible &&
          !compactInspectorCollapsed &&
          floatingComposerHeight > 0
            ? true
            : undefined
        "
        :style="{
          '--workspace-inspector-width': inspectorVisible ? '221px' : '0px',
          '--workspace-composer-height': `${floatingComposerHeight}px`
        }"
      >
        <div
          data-test-id="editor-canvas-surface"
          :inert="expandedBrowser"
          :class="{ invisible: expandedBrowser }"
          class="absolute inset-0 flex min-w-0 [--workspace-sidebar-toggle-top:calc(var(--workspace-header-inset)+0.5rem)] [--workspace-sidebar-toggle-size:2.25rem]"
        >
          <!-- Let the canvas reach the window edges while floating controls keep their inset. -->
          <CanvasSplitRoot
            :data-sidebar-hidden="layout[0] === 0 || undefined"
            :data-browser-hidden="!splitBrowser || undefined"
            class="data-[split=false]:-my-2 data-[split=false]:data-sidebar-hidden:-ml-2 data-[split=false]:data-browser-hidden:-mr-2"
          />
          <ActiveRoomOverlay />
          <div
            class="absolute top-(--workspace-sidebar-toggle-top) left-2 z-10 size-(--workspace-sidebar-toggle-size) rounded-full border border-island-border bg-panel p-[3px]"
          >
            <IconButton
              label="Toggle sidebar"
              size="sm"
              :aria-expanded="layout[0] !== 0"
              @mousedown="preserveComposerFocus"
              @click="toggleSidebar"
            >
              <icon-lucide-panel-left class="size-4" />
            </IconButton>
          </div>
          <EditorToolbar>
            <template #afterTool="{ tool }">
              <ToolbarButton v-if="tool === 'NOTE' && IS_TAURI" as-child>
                <IconButton label="Browser" size="md" class="size-7" @click="openStandaloneBrowser"
                  ><icon-lucide-globe class="size-4"
                /></IconButton>
              </ToolbarButton>
            </template>
            <template #default>
              <ToolbarButton as-child>
                <IconButton
                  label="Variables"
                  size="md"
                  class="size-7"
                  @click="openVariablesDialog(store)"
                  ><icon-lucide-diamond class="size-4"
                /></IconButton>
              </ToolbarButton>
              <FindLayersControl :anchor="canvasHost" />
            </template>
            <template #after>
              <div class="size-9 rounded-full border border-island-border bg-panel p-[3px]">
                <IconButton label="Command palette" size="sm" @click="emit('openCommandPalette')">
                  <icon-lucide-ellipsis class="size-4" />
                </IconButton>
              </div>
            </template>
          </EditorToolbar>

          <div
            v-show="inspectorVisible"
            data-canvas-obstacle
            :class="
              compactInspectorCollapsed
                ? 'h-10'
                : 'bottom-0 @max-[340px]/canvas:bottom-10 @max-[540px]/canvas:group-data-[stack-inspector=true]/canvas:bottom-[calc(var(--workspace-composer-height)+3.5rem)]'
            "
            class="absolute top-[calc(var(--workspace-header-inset)+2px)] right-0 z-10 flex w-(--workspace-inspector-width) max-w-[calc(100%-3.25rem)] flex-col overflow-hidden rounded-[14px] bg-panel shadow-lg after:pointer-events-none after:absolute after:inset-0 after:z-10 after:rounded-[inherit] after:ring-1 after:ring-island-border after:ring-inset"
          >
            <PropertiesPanel v-model:collapsed="inspectorCollapsed" :agent-on-left="true" />
          </div>
          <CanvasZoomControls
            class="absolute bottom-0 z-10"
            :class="
              inspectorVisible && !compactInspectorCollapsed
                ? 'right-[229px] @max-[340px]/canvas:right-0 @max-[540px]/canvas:group-data-[stack-inspector=true]/canvas:right-0'
                : 'right-0'
            "
          />
          <div
            ref="floatingComposer"
            class="pointer-events-none absolute bottom-12 left-4 z-10 flex justify-center @max-[728px]/canvas:left-13"
            :class="
              inspectorVisible && !compactInspectorCollapsed
                ? 'right-[245px] @max-[540px]/canvas:group-data-[stack-inspector=true]/canvas:right-0'
                : 'right-4 @max-[728px]/canvas:right-13 @max-[540px]/canvas:right-0'
            "
          />
        </div>
        <Teleport v-if="headerActions" :to="headerActions">
          <div
            data-canvas-obstacle
            class="flex h-[42px] items-center gap-1 rounded-full border border-island-border bg-panel px-2"
          >
            <CollabPanel class="min-w-0" />
            <PresentationControl />
            <IconButton
              v-if="IS_TAURI"
              label="Browser preview"
              data-test-id="browser-preview-open"
              size="sm"
              @click="openStandaloneBrowser"
            >
              <icon-lucide-globe class="size-4" />
            </IconButton>
            <IconButton
              label="Toggle inspector"
              size="sm"
              :toggle="true"
              :active="inspectorVisible"
              @click="toggleInspector"
            >
              <icon-lucide-panel-right class="size-4" />
            </IconButton>
            <IconButton
              :label="
                editor.startPreview({
                  shortcut: formatShortcut(appMenuShortcut('toggle-preview')) ?? ''
                })
              "
              data-test-id="editor-start-preview"
              @click="store.startPlay()"
            >
              <icon-lucide-play class="size-3.5" />
            </IconButton>
          </div>
        </Teleport>
        <div v-if="expandedBrowser" ref="expandedBrowserTarget" class="contents" />
      </div>
    </SplitterPanel>
    <SplitterResizeHandle v-if="splitBrowser" :class="horizontalSplitterStyles.handle()">
      <div :class="horizontalSplitterStyles.divider()" />
    </SplitterResizeHandle>
    <SplitterPanel
      v-if="splitBrowser"
      id="browser"
      ref="browserPane"
      :style="{ flexGrow: layout[2] ?? browserWidth }"
      :default-size="32"
      :min-size="20"
      :max-size="60"
      class="ml-2 flex min-w-0 flex-col overflow-hidden rounded-[20px] border border-island-border bg-panel"
    >
      <div ref="browserTarget" class="flex min-h-0 min-w-0 flex-1" />
    </SplitterPanel>
  </SplitterGroup>

  <div
    v-else-if="isMobile && showChrome && store.state.showUI"
    :key="'mobile-' + tab.id"
    class="relative flex min-h-0 flex-1 overflow-hidden"
  >
    <div :inert="browserOpen" class="relative flex min-w-0 flex-1">
      <EditorCanvas />
      <ActiveRoomOverlay />
      <MobileHud>
        <IconButton
          v-if="IS_TAURI"
          label="Browser preview"
          data-test-id="browser-preview-open"
          size="sm"
          @click="openStandaloneBrowser"
        >
          <icon-lucide-globe class="size-4" />
        </IconButton>
      </MobileHud>
      <EditorToolbar />
    </div>
    <MobileDrawer v-show="!browserOpen" />
    <div
      v-if="browserOpen"
      ref="compactBrowserTarget"
      class="absolute inset-2 z-20 flex overflow-hidden rounded-[14px] border border-island-border"
    />
  </div>

  <div v-else-if="showChrome" :key="'collapsed-' + tab.id" class="flex flex-1 overflow-hidden">
    <div class="relative flex min-w-0 flex-1">
      <EditorCanvas />
      <ActiveRoomOverlay />
      <WorkspacePill
        v-if="!isMobile && playingAlone"
        mode="preview"
        :document-name="store.state.documentName"
        :shortcut="formatShortcut(appMenuShortcut('toggle-preview')) ?? ''"
        @reset="store.resetPlay()"
        @leave="store.stopPlay()"
      />
    </div>
  </div>

  <div v-else :key="'bare-' + tab.id" class="flex flex-1 overflow-hidden">
    <div class="relative flex min-w-0 flex-1">
      <EditorCanvas />
      <ActiveRoomOverlay />
    </div>
  </div>

  <Teleport
    v-if="
      headerActions &&
      showChrome &&
      !isMobile &&
      !roomPending &&
      !playingAlone &&
      !store.state.showUI
    "
    :to="headerActions"
  >
    <WorkspacePill
      mode="collapsed"
      :document-name="store.state.documentName"
      :shortcut="formatShortcut(appMenuShortcut('toggle-ui')) ?? ''"
      @show-ui="store.state.showUI = true"
    />
  </Teleport>

  <Teleport
    v-if="browserOpen && showChrome && store.state.showUI && !playingAlone && !roomPending"
    :to="browserHost ?? undefined"
    :disabled="!browserHost"
  >
    <BrowserPreviewControl
      :key="canvasBrowserSidebar?.id ?? 'standalone-preview'"
      ref="browserControl"
      v-model:open="browserOpen"
      v-model:coding-mode="codingMode"
      :session="browserSession"
      :canvas-browser="canvasBrowserSidebar ?? undefined"
      :compact="isMobile"
      :class="
        expandedBrowser
          ? 'absolute top-[calc(var(--workspace-header-inset)+2px)] right-0 bottom-0 left-2 z-20 overflow-hidden rounded-[20px] border border-island-border'
          : ''
      "
    />
  </Teleport>

  <VariablesDialog />
  <StatusesDialog />
  <CommentDeleteDialog />
  <BrowserPreviewPopupDialog v-if="IS_TAURI" />
  <ChatWebLinkDialog
    v-if="IS_TAURI && !isMobile"
    ref="chatWebLink"
    :open-sidebar="openWebLinkInSidebar"
  />
</template>
