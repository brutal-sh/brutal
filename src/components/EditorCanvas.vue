<script setup lang="ts">
import { useDocumentVisibility, useTimeoutFn } from '@vueuse/core'
import {
  ContextMenuPortal,
  ContextMenuRoot,
  ContextMenuTrigger,
  PopoverContent,
  PopoverPortal,
  PopoverRoot
} from 'reka-ui'
import { computed, onUnmounted, shallowRef, useTemplateRef, watch, type Component } from 'vue'
import IconLucideAlignHorizontalSpaceBetween from '~icons/lucide/align-horizontal-space-between'
import IconLucideAlignVerticalSpaceBetween from '~icons/lucide/align-vertical-space-between'
import IconLucidePanelBottom from '~icons/lucide/panel-bottom'
import IconLucidePanelLeft from '~icons/lucide/panel-left'
import IconLucidePanelRight from '~icons/lucide/panel-right'
import IconLucidePanelTop from '~icons/lucide/panel-top'

import type { PlacedStatusLabel } from '@open-pencil/core/canvas'
import {
  AUTO_LAYOUT_PADDING_EDITOR_OFFSET_X,
  AUTO_LAYOUT_PADDING_EDITOR_OFFSET_Y,
  COMPONENT_LABEL_ICON_GAP,
  COMPONENT_LABEL_ICON_SIZE,
  SECTION_TITLE_GAP,
  SECTION_TITLE_HEIGHT
} from '@open-pencil/core/constants'
import type { ViewportTransform } from '@open-pencil/core/geometry'
import { PlayIslands, useCanvasInput } from '@open-pencil/vue/canvas'
import { useCanvasDrop } from '@open-pencil/vue/canvas/drop'
import { useCanvasIssueMarkers } from '@open-pencil/vue/canvas/issues'
import { useCanvasVirtualReference } from '@open-pencil/vue/canvas/overlays'
import { useCanvasStatusLabels } from '@open-pencil/vue/canvas/statuses'
import { useCanvas } from '@open-pencil/vue/canvas/surface'
import { useTextEdit } from '@open-pencil/vue/canvas/text-edit'
import { toolCursor } from '@open-pencil/vue/editor/tool-cursor'
import { autoLayoutValueAnchor, type AutoLayoutValueField } from '@open-pencil/vue/shared/input'

import { useAIChat } from '@/app/ai/chat/use'
import { useEditorStore } from '@/app/editor/active-store'
import { useCanvasCollaborationAwareness } from '@/app/editor/canvas/collaboration-awareness'
import { createCanvasContextSelection } from '@/app/editor/canvas/context-selection'
import { canvasOverlayObstacles } from '@/app/editor/canvas/obstacles'
import { releaseEditorCanvas } from '@/app/editor/canvas/surfaces'
import { useFollowView } from '@/app/presence/follow-view'
import { appRuntimeConfig } from '@/app/runtime/config'
import { appPreferences } from '@/app/settings/preferences/store'
import { animationsEnabled } from '@/app/shell/motion'
import CommentsLayer from '@/components/comments/CommentsLayer.vue'
import IssueMarkerTooltip from '@/components/design-check/IssueMarkerTooltip.vue'
import PreparationOverlay from '@/components/preparation/canvas/PreparationOverlay.vue'
import FollowFrame from '@/components/presence/FollowFrame.vue'
import StatusLabelMenu from '@/components/statuses/StatusLabelMenu.vue'
import AppDropOverlay from '@/components/ui/feedback/AppDropOverlay.vue'
import { motionStyles } from '@/theme/motion/styles'
import { floatingSurface } from '@/theme/overlay'

import CanvasBrowserLayers from './canvas/CanvasBrowserLayers.vue'
import CanvasMenu from './canvas/CanvasMenu.vue'
import EditorCanvasSurface from './canvas/EditorCanvasSurface.vue'
import ImageCropOverlay from './canvas/image-crop/ImageCropOverlay.vue'
import CanvasLabelEditor from './canvas/labels/CanvasLabelEditor.vue'
import { canvasLabelPresentation } from './canvas/labels/presentation'
import NumberField from './inputs/NumberField.vue'

const { paneId } = defineProps<{
  paneId?: string
}>()

const store = useEditorStore()
const sceneCanvasRef = shallowRef<HTMLCanvasElement | null>(null)
const canvasRef = shallowRef<HTMLCanvasElement | null>(null)

const isActivePane = computed(() => !paneId || store.activePaneId.value === paneId)
const followView = useFollowView(useTemplateRef<HTMLElement>('area'))

function activatePane() {
  if (paneId) store.setActivePane(paneId)
}

function updatePaneCursor(cx: number, cy: number) {
  if (isActivePane.value) updateCursor(cx, cy)
}

const getRenderState = paneId ? () => store.getPaneRenderState(paneId) : undefined
/** This pane's view: its pan, zoom, page, and whether it previews. */
const paneView = computed(() => (paneId ? store.getPaneRenderState(paneId) : store.state))
const onViewportResize = (width: number, height: number) => {
  if (width <= 0 || height <= 0) return
  if (isActivePane.value) store.setViewportSize(width, height)
  store.resizePane(paneId ?? store.activePaneId.value, width, height, store.pan)
}

const { updateCursor } = useCanvasCollaborationAwareness(store)
const { selectAtContextPoint } = createCanvasContextSelection(canvasRef, store)

const shouldSuspendRender = () =>
  store.state.preparation !== null &&
  store.state.preparation.kind !== 'font-retry' &&
  store.state.preparation.phase !== 'preparing-render'

const prepareFrame = (width: number, height: number) =>
  !isActivePane.value || store.prepareCanvasFrame(width, height)

/** The pan and zoom of the scene's last drawn frame, which preview islands follow. */
const drawnView = shallowRef<ViewportTransform | null>(null)

// The tab's scene is presented only here once the canvas can draw, so waiting for it times out
// only while it is shown and drawing, not while the renderer and its fonts download.
const detachCanvas = shallowRef<(() => void) | null>(null)
onUnmounted(() => detachCanvas.value?.())
function canvasReady() {
  store.markCanvasReady()
  detachCanvas.value ??= store.preparationController.attachCanvas()
}

const { renderNow: presentScene } = useCanvas(sceneCanvasRef, store, {
  layer: 'scene',
  onCanvasRelease: releaseEditorCanvas,
  onFrame: (view) => {
    drawnView.value = view
  },
  sceneRenderer: appRuntimeConfig.sceneRenderer,
  onReady: canvasReady,
  onFailed: (error) =>
    store.preparationController.failCanvas(
      new Error('The canvas could not start', { cause: error })
    ),
  shouldSuspendRender,
  prepareFrame,
  showRulers: false,
  getRenderState,
  onViewportResize,
  onPresented: ({ sceneVersion }) =>
    store.preparationController.acknowledgePresentation(sceneVersion),
  onPresentation: (colorSpace) => {
    store.state.canvasPresentation = colorSpace
  }
})

// A visible WebView can miss an animation callback while presenting a prepared document.
// Let an attached scene draw once if its normal frame has not acknowledged the scene yet.
const FIRST_PRESENTATION_FALLBACK_MS = 150
const visibility = useDocumentVisibility()
const pendingPresentation = computed(() => {
  const preparation = store.state.preparation
  return detachCanvas.value &&
    isActivePane.value &&
    visibility.value === 'visible' &&
    preparation?.phase === 'preparing-render'
    ? preparation.id
    : null
})
const { start: schedulePresentation, stop: cancelPresentation } = useTimeoutFn(
  () => {
    if (pendingPresentation.value !== null) presentScene()
  },
  FIRST_PRESENTATION_FALLBACK_MS,
  { immediate: false }
)
watch(
  pendingPresentation,
  (id) => {
    cancelPresentation()
    if (id !== null) schedulePresentation()
  },
  { immediate: true, flush: 'post' }
)

const {
  hitTestSectionTitle,
  hitTestComponentLabel,
  hitTestFrameTitle,
  hitTestIssueMarker,
  hitTestStatusLabel
} = useCanvas(canvasRef, store, {
  layer: 'overlays',
  onCanvasRelease: releaseEditorCanvas,
  // The scene canvas reports a canvas that cannot start.
  onFailed: () => undefined,
  get showRulers() {
    return appRuntimeConfig.showRulers && store.state.showRulers && paneView.value.play === null
  },
  getOverlayObstacles: () => canvasOverlayObstacles(canvasRef.value),
  shouldSuspendRender,
  prepareFrame,
  getRenderState,
  onViewportResize
})
const {
  drag,
  cursorOverride,
  canvasLabelEdit,
  updateCanvasLabelEdit,
  commitCanvasLabelEdit,
  cancelCanvasLabelEdit,
  autoLayoutValueEdit,
  updateAutoLayoutValueEdit,
  commitAutoLayoutValueEdit,
  cancelAutoLayoutValueEdit,
  cleanupInteractions
} = useCanvasInput(
  canvasRef,
  store,
  hitTestSectionTitle,
  hitTestComponentLabel,
  hitTestFrameTitle,
  updatePaneCursor,
  activatePane,
  () => isActivePane.value,
  () => appPreferences.value.navigation.zoomSpeed,
  () => animationsEnabled.value && appPreferences.value.navigation.panMomentum
)

watch(isActivePane, (active) => {
  if (!active) cleanupInteractions()
})
onUnmounted(cleanupInteractions)

const { activeTab: propertiesTab } = useAIChat()
const openStatusLabel = shallowRef<PlacedStatusLabel | null>(null)
const { cursor: statusLabelCursor } = useCanvasStatusLabels(canvasRef, store, {
  hitTest: hitTestStatusLabel,
  onActivate: (label) => {
    activatePane()
    openStatusLabel.value = label
  }
})
const { detailMarker: hoveredIssueMarker, cursor: issueMarkerCursor } = useCanvasIssueMarkers(
  canvasRef,
  store,
  {
    hitTest: hitTestIssueMarker,
    onHover: (marker) => store.designCheck.highlightMarker(marker?.nodeIds ?? null),
    onActivate: (marker) => {
      activatePane()
      propertiesTab.value = 'lint'
      // An edge pin leads to its nearest issue; a marker opens every layer it covers.
      const nodeIds = marker.direction ? marker.nodeIds.slice(0, 1) : marker.nodeIds
      store.designCheck.openMarker(nodeIds)
      if (marker.direction) store.revealNodes(nodeIds)
    }
  }
)

useTextEdit(canvasRef, store, { isEnabled: () => isActivePane.value })
const { isDraggingOver } = useCanvasDrop(canvasRef, store, activatePane)

const valueFieldIcons = {
  paddingTop: IconLucidePanelTop,
  paddingRight: IconLucidePanelRight,
  paddingBottom: IconLucidePanelBottom,
  paddingLeft: IconLucidePanelLeft
} satisfies Record<Exclude<AutoLayoutValueField, 'itemSpacing'>, Component>

const canvasLabelEditNode = computed(() => {
  const edit = canvasLabelEdit.value
  return edit ? store.graph.getNode(edit.nodeId) : null
})
const canvasLabelEditAnchor = computed(() => {
  const node = canvasLabelEditNode.value
  if (!node) return null
  const origin = store.graph.getAbsolutePosition(node.id)
  const { zoom, panX, panY } = store.state
  const kind = canvasLabelEdit.value?.kind
  // The canvas starts an upright label on a whole screen pixel; the field starts on the same one.
  const abs = {
    x: (Math.round(origin.x * zoom + panX) - panX) / zoom,
    y: (Math.round(origin.y * zoom + panY) - panY) / zoom
  }
  // A component's name starts after its diamond, which keeps its screen size at any zoom.
  if (kind === 'component-label')
    return { x: abs.x + (COMPONENT_LABEL_ICON_SIZE + COMPONENT_LABEL_ICON_GAP) / zoom, y: abs.y }
  // A section inside another draws its title inside its top-left corner instead of above it.
  const nested = node.parentId && store.graph.closest(node.parentId, (n) => n.type === 'SECTION')
  if (kind === 'section-title' && nested) {
    const inset = SECTION_TITLE_GAP / zoom
    return {
      x: abs.x + inset,
      y: abs.y + inset + (SECTION_TITLE_HEIGHT + SECTION_TITLE_GAP) / zoom
    }
  }
  return { x: abs.x, y: abs.y }
})
const canvasLabelEditReference = useCanvasVirtualReference(canvasRef, store, canvasLabelEditAnchor)
const canvasLabelEditPresentation = computed(() =>
  canvasLabelPresentation(store, canvasLabelEditNode.value ?? null, canvasLabelEdit.value?.kind)
)

const valueEditorAnchor = computed(() => {
  const edit = autoLayoutValueEdit.value
  return edit ? autoLayoutValueAnchor(store, edit.nodeId, edit.field, edit.gap) : null
})
const valueEditorReference = useCanvasVirtualReference(canvasRef, store, valueEditorAnchor)
const valueEditorIcon = computed(() => {
  const edit = autoLayoutValueEdit.value
  if (!edit) return IconLucidePanelTop
  if (edit.field !== 'itemSpacing') return valueFieldIcons[edit.field]
  return store.graph.getNode(edit.nodeId)?.layoutMode === 'VERTICAL'
    ? IconLucideAlignVerticalSpaceBetween
    : IconLucideAlignHorizontalSpaceBetween
})

watch(
  () => appPreferences.value.appearance.pointer === 'left',
  (mirrored) => {
    store.state.mirrorPresencePointers = mirrored
    store.requestRepaint()
  },
  { immediate: true }
)

const cursor = computed(() => {
  if (
    store.state.nodeEditCutMode &&
    store.state.activeTool === 'SELECT' &&
    drag.value?.type !== 'pan'
  )
    return 'crosshair'
  const cursor = toolCursor(
    store.state.activeTool,
    issueMarkerCursor.value ?? statusLabelCursor.value ?? cursorOverride.value
  )
  if (cursor === 'default') return 'var(--app-pointer, default)'
  if (cursor === 'pointer') return 'var(--app-link-pointer, pointer)'
  return cursor
})
</script>

<template>
  <ContextMenuRoot :modal="false">
    <ContextMenuTrigger as-child @contextmenu.capture="selectAtContextPoint">
      <div
        ref="area"
        data-test-id="canvas-area"
        :data-pane-id="paneId"
        :data-active-pane="isActivePane ? 'true' : 'false'"
        class="canvas-area relative min-h-0 min-w-0 flex-1 overflow-hidden"
        @pointerdown.capture="activatePane"
        @focusin.capture="activatePane"
        @wheel.capture="activatePane"
        @dragenter.capture="activatePane"
      >
        <EditorCanvasSurface v-model:element="sceneCanvasRef" layer="scene" :pane-id="paneId" />
        <EditorCanvasSurface
          v-model:element="canvasRef"
          layer="overlays"
          :pane-id="paneId"
          :cursor="cursor"
        />
        <ImageCropOverlay
          v-if="isActivePane && store.imageCrop.target.value"
          :viewport="paneView"
        />
        <PlayIslands :view="paneView" :drawn="drawnView" :canvas="canvasRef" />
        <CanvasBrowserLayers
          v-if="isActivePane && paneView.play === null && canvasRef"
          :canvas="canvasRef"
          :view="paneView"
        />
        <AppDropOverlay :visible="isDraggingOver" />
        <IssueMarkerTooltip :marker="hoveredIssueMarker" :canvas="canvasRef" />
        <StatusLabelMenu
          :label="openStatusLabel"
          :canvas="canvasRef"
          @close="openStatusLabel = null"
        />
        <CanvasLabelEditor
          :edit="canvasLabelEdit"
          :presentation="canvasLabelEditPresentation"
          :reference="canvasLabelEditReference"
          @update="updateCanvasLabelEdit"
          @commit="commitCanvasLabelEdit"
          @cancel="cancelCanvasLabelEdit"
        />
        <PopoverRoot :open="!!autoLayoutValueEdit">
          <PopoverPortal>
            <PopoverContent
              v-if="autoLayoutValueEdit && valueEditorReference"
              :reference="valueEditorReference"
              side="top"
              align="center"
              :side-offset="AUTO_LAYOUT_PADDING_EDITOR_OFFSET_Y"
              :align-offset="AUTO_LAYOUT_PADDING_EDITOR_OFFSET_X"
              :collision-padding="8"
              :class="['z-50 w-20 p-1', floatingSurface, motionStyles.floating]"
              data-test-id="auto-layout-value-editor"
              @keydown.escape.prevent="cancelAutoLayoutValueEdit"
              @open-auto-focus.prevent
            >
              <NumberField
                :model-value="autoLayoutValueEdit.value"
                :min="0"
                :step="1"
                data-test-id="auto-layout-value-input"
                @update:model-value="updateAutoLayoutValueEdit"
                @commit="(value: number) => commitAutoLayoutValueEdit(value)"
                @editing-change="
                  (editing: boolean) =>
                    !editing &&
                    autoLayoutValueEdit &&
                    commitAutoLayoutValueEdit(autoLayoutValueEdit.value)
                "
              >
                <template #icon>
                  <component :is="valueEditorIcon" class="size-3.5" />
                </template>
              </NumberField>
            </PopoverContent>
          </PopoverPortal>
        </PopoverRoot>
        <FollowFrame
          v-if="isActivePane && followView.label.value"
          :followed="followView.label.value"
          @stop="followView.stop"
        />
        <CommentsLayer v-if="isActivePane" :canvas-el="canvasRef" :drawn="drawnView" />
        <PreparationOverlay
          v-if="store.state.preparation && store.state.preparation.kind !== 'font-retry'"
          :preparation="store.state.preparation"
        />
      </div>
    </ContextMenuTrigger>

    <ContextMenuPortal>
      <CanvasMenu />
    </ContextMenuPortal>
  </ContextMenuRoot>
</template>
