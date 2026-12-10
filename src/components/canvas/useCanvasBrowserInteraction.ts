import { useEventListener } from '@vueuse/core'
import { watch } from 'vue'

import { placeLiveCanvasBrowser } from '@/app/browser-preview/canvas/layers'
import { hasPreviewOverlay } from '@/app/browser-preview/dock'
import type { CanvasBrowserInput } from '@/app/browser-preview/schema'
import { appPreferences } from '@/app/settings/preferences/store'

import { useCanvasBrowserFocusParking } from './useCanvasBrowserFocusParking'
import { bringBrowserIntoView } from './useCanvasBrowserLayout'
import type { Tile } from './useCanvasBrowserTile'

export type Interaction = ReturnType<typeof useCanvasBrowserInteraction>

export function useCanvasBrowserInteraction(tile: Tile, stopPresentation: () => void) {
  const { parked: parkedAfterFocusSwitch, reset: resetFocusParking } = useCanvasBrowserFocusParking(
    tile.props.browser.id,
    tile.focusedId,
    () =>
      tile.activeStore.value === tile.store &&
      tile.lease.live.value &&
      tile.placed.value &&
      !tile.docked.value &&
      // Visible worktrees need to paint local dev-server updates even when a sibling has focus.
      !tile.lease.session.worktree &&
      !tile.props.presentationTarget &&
      !tile.props.suspended &&
      tile.lease.status.value === 'ready' &&
      tile.props.drag.activeId.value !== tile.props.browser.id &&
      !tile.editingAddress.value
  )

  const pending = usePendingFocus(tile, resetFocusParking)
  return {
    parkedAfterFocusSwitch,
    ...pending,
    handleBrowserInput: (event: CanvasBrowserInput) =>
      handleBrowserInput(tile, event, stopPresentation),
    openLinkOnCanvas: (url: string) => openLinkOnCanvas(tile, url),
    wakeParkedBrowser: () => {
      if (parkedAfterFocusSwitch.value) pending.transferFocus()
    }
  }
}

function usePendingFocus(tile: Tile, resetFocusParking: () => void) {
  let stopPendingBrowserFocus: (() => void) | null = null
  watch(tile.lease.live, (opened) => {
    if (opened) return
    cancelPendingBrowserFocus()
    resetFocusParking()
  })

  watch(tile.docked, (opened) => {
    // The sidebar already made this browser live. Return it without a second wake.
    if (!opened) return
    cancelPendingBrowserFocus()
    resetFocusParking()
  })

  function cancelPendingBrowserFocus() {
    stopPendingBrowserFocus?.()
    stopPendingBrowserFocus = null
  }

  function transferFocus() {
    autoFrameBrowserClick(tile)
    cancelPendingBrowserFocus()
    // An interaction after Resume takes priority over the delayed native focus transfer.
    const stopInteraction = useEventListener(
      document,
      ['focusin', 'pointerdown'],
      cancelPendingBrowserFocus,
      { capture: true }
    )
    const stopBlur = useEventListener(window, 'blur', cancelPendingBrowserFocus)
    stopPendingBrowserFocus = () => {
      stopInteraction()
      stopBlur()
    }
    tile.focusedId.value = tile.props.browser.id
    resetFocusParking()
  }

  return { transferFocus, cancelPendingBrowserFocus, focusPending: () => !!stopPendingBrowserFocus }
}

function autoFrameBrowserClick(tile: Tile) {
  if (
    appPreferences.value.browser.autoFrameOnOpen &&
    !tile.props.drag.activeId.value &&
    !hasPreviewOverlay()
  )
    bringBrowserIntoView(tile)
}

function handleBrowserInput(tile: Tile, event: CanvasBrowserInput, stopPresentation: () => void) {
  const canInteract = () =>
    !tile.disposed &&
    tile.ownsPlacement() &&
    tile.placed.value &&
    !tile.props.suspended &&
    !tile.props.presentationTarget &&
    tile.activeStore.value === tile.store
  if (event.kind === 'focused') {
    if (canInteract()) tile.focusedId.value = tile.props.browser.id
    return
  }

  if (event.kind === 'clicked') {
    // Let the page receive mouse-up before moving its native view.
    requestAnimationFrame(() => {
      if (canInteract()) autoFrameBrowserClick(tile)
    })
    return
  }

  if (event.kind === 'picker-cancelled') {
    tile.props.drag.cancelled(tile.props.browser.id, event.token)
    return
  }

  if (tile.docked.value) return
  if (tile.props.presentationTarget) {
    if (!tile.props.presentationSuspended && tile.placed.value) stopPresentation()
  } else if (
    tile.placed.value &&
    !tile.props.suspended &&
    document.hasFocus() &&
    !hasPreviewOverlay()
  ) {
    tile.props.canvas.focus({ preventScroll: true })
  }
}

function openLinkOnCanvas(tile: Tile, url: string) {
  if (
    (tile.docked.value || tile.placed.value) &&
    !tile.props.suspended &&
    tile.lease.isCurrent() &&
    !hasPreviewOverlay()
  )
    placeLiveCanvasBrowser(tile.store, url)
}
