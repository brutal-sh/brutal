import { useElementBounding } from '@vueuse/core'
import { isEqual } from 'es-toolkit'
import { computed, type ComputedRef } from 'vue'

import {
  canvasBrowserPlacement,
  type CanvasBrowserPlacement
} from '@/app/browser-preview/canvas/layers'
import {
  CANVAS_BROWSER_HEADER_HEIGHT,
  CANVAS_BROWSER_MIN_WIDTH,
  revealCanvasBrowser,
  visibleCanvasBrowserBounds
} from '@/app/browser-preview/canvas/viewport'
import { hasPreviewOverlay, previewDockViewport } from '@/app/browser-preview/dock'
import { canvasOverlayObstacles, canvasViewportRect } from '@/app/editor/canvas/obstacles'
import { appPreferences } from '@/app/settings/preferences/store'

import type { Tile } from './useCanvasBrowserTile'

// Preserve full button targets when the expanded header exposes optional actions.
const COMPACT_HEADER_WIDTH = 336
const CONTEXT_ACTION_HEADER_WIDTH = 112
const BOTH_CONTEXT_ACTIONS_HEADER_WIDTH = 132
const TILE_BORDER_WIDTH = 1

export function useCanvasBrowserLayout(tile: Tile) {
  const tileBounds = computed(() => ({
    x: tile.props.browser.x * tile.props.view.zoom + tile.props.view.panX,
    y: tile.props.browser.y * tile.props.view.zoom + tile.props.view.panY,
    width: tile.props.browser.width * tile.props.view.zoom,
    height: tile.props.browser.height * tile.props.view.zoom
  }))
  const headerBounds = computed(() => {
    const { x, y, width } = tileBounds.value
    return visibleCanvasBrowserBounds(
      {
        x: x + TILE_BORDER_WIDTH,
        y: y + TILE_BORDER_WIDTH,
        width: width - 2 * TILE_BORDER_WIDTH,
        height: CANVAS_BROWSER_HEADER_HEIGHT
      },
      tile.props.chromeGeometry.viewport,
      tile.props.chromeGeometry.obstacles,
      CANVAS_BROWSER_HEADER_HEIGHT
    )
  })

  const headerWidth = computed(() => headerBounds.value?.width ?? 0)
  const compact = computed(() => headerWidth.value < COMPACT_HEADER_WIDTH - 2 * TILE_BORDER_WIDTH)
  const roomForContextAction = computed(
    () => headerWidth.value >= CONTEXT_ACTION_HEADER_WIDTH - 2 * TILE_BORDER_WIDTH
  )
  const revealOnly = computed(
    () => headerWidth.value < CANVAS_BROWSER_MIN_WIDTH - 2 * TILE_BORDER_WIDTH
  )
  const headerStyle = computed(() => ({
    height: `${CANVAS_BROWSER_HEADER_HEIGHT}px`,
    width: `${headerWidth.value}px`,
    marginLeft: `${(headerBounds.value?.x ?? tileBounds.value.x) - tileBounds.value.x - TILE_BORDER_WIDTH}px`
  }))
  const style = computed(() => ({
    left: `${tileBounds.value.x}px`,
    top: `${tileBounds.value.y}px`,
    width: `${tileBounds.value.width}px`,
    height: `${tileBounds.value.height}px`
  }))

  return { style, headerStyle, headerWidth, compact, roomForContextAction, revealOnly }
}

export type TileLayout = ReturnType<typeof useCanvasBrowserLayout>

export function useCanvasBrowserReveal(
  tile: Tile,
  layout: TileLayout,
  parkedAfterFocusSwitch: ComputedRef<boolean>,
  canAttachStill: ComputedRef<boolean>
) {
  const { compact, headerWidth, roomForContextAction } = layout
  const canvasBounds = useElementBounding(() => tile.props.canvas)
  const browserBounds = useElementBounding(tile.body)
  const canReveal = computed(
    () =>
      !tile.docked.value &&
      tile.lease.live.value &&
      !parkedAfterFocusSwitch.value &&
      (!tile.placed.value || !!tile.appliedPlacement.value?.clip) &&
      !tile.props.suspended
  )
  const revealFromLeadingEdge = computed(() => {
    const clip = tile.appliedPlacement.value?.clip
    const right = clip ? clip.x + clip.width : Math.min(canvasBounds.right.value, window.innerWidth)
    return browserBounds.right.value > right
  })

  const showInlineReveal = computed(
    () =>
      canReveal.value &&
      roomForContextAction.value &&
      (!compact.value ||
        (revealFromLeadingEdge.value &&
          (!canAttachStill.value || headerWidth.value >= BOTH_CONTEXT_ACTIONS_HEADER_WIDTH)))
  )

  return { canvasBounds, browserBounds, canReveal, revealFromLeadingEdge, showInlineReveal }
}

function presentationPlacement(tile: Tile) {
  const body = tile.presentationBody.value
  if (
    !body ||
    tile.props.presentationSuspended ||
    hasPreviewOverlay('browser-presentation') ||
    (tile.local.value && !tile.lease.live.value)
  )
    return null
  const placement = previewDockViewport({
    rect: body.getBoundingClientRect(),
    preset: tile.preset.value,
    windowWidth: window.innerWidth,
    windowHeight: window.innerHeight,
    zoom: 1
  })

  return avoidNotificationOverlap(
    tile,
    placement && { bounds: placement.bounds, viewport: placement.viewport }
  )
}

function avoidNotificationOverlap(tile: Tile, placement: CanvasBrowserPlacement | null) {
  if (!placement || !tile.props.chromeGeometry.notifications.length) return placement
  const exposed = placement.clip ?? placement.bounds
  const clip = visibleCanvasBrowserBounds(
    placement.bounds,
    exposed,
    tile.props.chromeGeometry.notifications
  )
  if (!clip) return null
  return isEqual(clip, exposed) ? placement : { ...placement, clip }
}

export function placementAfterReveal(
  tile: Tile,
  canvasBounds: ReturnType<typeof useCanvasBrowserReveal>['canvasBounds'],
  parkedAfterFocusSwitch: ComputedRef<boolean>
) {
  if (tile.docked.value) {
    tile.appliedPlacement.value = null
    return undefined
  }

  if (tile.props.presentationTarget) return presentationPlacement(tile)
  const showBrowser = tile.lease.live.value && !tile.props.suspended && !hasPreviewOverlay()
  if (showBrowser && parkedAfterFocusSwitch.value) return 'offscreen'
  const visibleBody = showBrowser ? tile.body.value : null
  if (!visibleBody) return null
  const placement = canvasBrowserPlacement(
    visibleBody.getBoundingClientRect(),
    tile.props.canvas.getBoundingClientRect(),
    {
      width: tile.props.browser.width,
      height: tile.props.browser.height - CANVAS_BROWSER_HEADER_HEIGHT / tile.props.view.zoom
    },
    canvasOverlayObstacles(tile.props.canvas)
  )
  if (
    visibleBody &&
    canvasBounds.width.value > 0 &&
    canvasBounds.height.value > 0 &&
    tile.lease.takeInitialWorktreeReveal() &&
    appPreferences.value.browser.autoFrameOnOpen &&
    (!placement || placement === 'offscreen' || placement.clip) &&
    tile.store.state.selectedIds.has(tile.props.browser.id) &&
    bringBrowserIntoView(tile)
  ) {
    // Let the viewport watcher reschedule with the new canvas transform.
    return undefined
  }

  return placement === 'offscreen' ? placement : avoidNotificationOverlap(tile, placement)
}

export function bringBrowserIntoView(tile: Tile) {
  // The pane preserves its center when a dock closes. Apply that resize before framing.
  const { clientWidth, clientHeight } = tile.props.canvas
  tile.store.setViewportSize(clientWidth, clientHeight)
  tile.store.resizePane(tile.store.activePaneId.value, clientWidth, clientHeight, tile.store.pan)
  const next = revealCanvasBrowser(
    tile.props.browser,
    tile.store.state,
    canvasViewportRect(tile.props.canvas),
    canvasOverlayObstacles(tile.props.canvas)
  )
  if (!next) return false
  tile.store.centerOn(
    (clientWidth / 2 - next.panX) / next.zoom,
    (clientHeight / 2 - next.panY) / next.zoom,
    next.zoom
  )
  return true
}
