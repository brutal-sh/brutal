import { useElementBounding, useTimeoutFn } from '@vueuse/core'
import { watch, onScopeDispose } from 'vue'

import type { CanvasBrowserPlacement } from '@/app/browser-preview/canvas/layers'
import { hasPreviewOverlay } from '@/app/browser-preview/dock'

import type { Interaction } from './useCanvasBrowserInteraction'
import {
  placementAfterReveal,
  type TileLayout,
  type useCanvasBrowserReveal
} from './useCanvasBrowserLayout'
import type { Tile } from './useCanvasBrowserTile'

type Reveal = ReturnType<typeof useCanvasBrowserReveal>

export function useCanvasBrowserSync(
  tile: Tile,
  layout: TileLayout,
  reveal: Reveal,
  interaction: Interaction
) {
  const scheduleSync = useSyncQueue(tile, reveal, interaction)
  watchPlacement(tile, layout, reveal, interaction, scheduleSync)
  watchBackdrop(tile)
  // A compact menu can still be waiting for placement when edit access is revoked.
  watch(
    () => tile.store.state.readOnly,
    (disabled) => {
      if (disabled) tile.pickerAfterMenu = false
    },
    { flush: 'sync' }
  )

  function setPickerFromMenu(armed: boolean) {
    tile.pickerAfterMenu = armed
    if (!armed) {
      tile.props.drag.stop(tile.props.browser.id)
      return
    }
    // Start only once the editor has put the native guest back on the canvas.
    tile.requested++
    scheduleSync()
  }

  return { togglePicker: () => togglePicker(tile), setPickerFromMenu }
}

function useSyncQueue(tile: Tile, reveal: Reveal, interaction: Interaction) {
  let frame = 0
  let running = false
  function scheduleSync() {
    if (tile.disposed || running || frame) return
    frame = requestAnimationFrame(async () => {
      frame = 0
      running = true
      const revision = tile.requested
      try {
        const position = placementAfterReveal(
          tile,
          reveal.canvasBounds,
          interaction.parkedAfterFocusSwitch
        )
        if (position === undefined) return
        const placement = position === 'offscreen' ? null : position
        if (!placement) tile.props.drag.stop(tile.props.browser.id)
        if (placement)
          await tile.lease.listen(interaction.handleBrowserInput, interaction.openLinkOnCanvas)
        if (!tile.ownsPlacement()) return
        await tile.lease.session.sync(position)
        if (tile.ownsPlacement() && revision === tile.requested)
          await applyPlacement(tile, interaction, placement)
      } catch (reason) {
        if (!tile.disposed) {
          interaction.cancelPendingBrowserFocus()
          tile.pickerAfterMenu = false
          tile.appliedPlacement.value = null
          tile.error.value = String(reason)
        }
      } finally {
        running = false
        if (revision !== tile.requested) scheduleSync()
      }
    })
  }

  onScopeDispose(() => {
    tile.disposed = true
    interaction.cancelPendingBrowserFocus()
    cancelAnimationFrame(frame)
    tile.props.drag.stop(tile.props.browser.id)
    tile.lease.release()
  })

  return scheduleSync
}

function watchPlacement(
  tile: Tile,
  layout: TileLayout,
  reveal: Reveal,
  interaction: Interaction,
  scheduleSync: () => void
) {
  const { browserBounds, canvasBounds } = reveal
  const { parkedAfterFocusSwitch } = interaction
  const { style } = layout
  const presentationBounds = useElementBounding(tile.presentationBody)
  watch(
    [
      tile.lease.live,
      parkedAfterFocusSwitch,
      tile.docked,
      () => tile.props.suspended,
      () => tile.props.chromeGeometry,
      style,
      tile.body,
      () => tile.props.presentationTarget,
      () => tile.props.presentationSuspended,
      tile.presentationBody,
      presentationBounds.x,
      presentationBounds.y,
      presentationBounds.width,
      presentationBounds.height,
      tile.preset,
      canvasBounds.x,
      canvasBounds.y,
      canvasBounds.width,
      canvasBounds.height,
      browserBounds.x,
      browserBounds.y,
      browserBounds.width,
      browserBounds.height
    ],
    () => {
      tile.requested++
      scheduleSync()
    },
    { flush: 'post', immediate: true }
  )
}

async function applyPlacement(
  tile: Tile,
  interaction: Interaction,
  placement: CanvasBrowserPlacement | null
) {
  const wasPlaced = tile.placed.value
  tile.appliedPlacement.value = placement
  tile.error.value = ''
  if (wasPlaced && !placement) refreshParkedStill(tile)
  if (placement && interaction.focusPending()) {
    interaction.cancelPendingBrowserFocus()
    if (
      !tile.props.presentationTarget &&
      !tile.failed.value &&
      tile.activeStore.value === tile.store &&
      tile.focusedId.value === tile.props.browser.id
    )
      await tile.lease.session.action('focus')
  }

  if (
    tile.pickerAfterMenu &&
    !tile.props.presentationTarget &&
    !tile.props.suspended &&
    !hasPreviewOverlay()
  ) {
    tile.pickerAfterMenu = false
    if (placement && !tile.failed.value && !tile.props.readOnly) togglePicker(tile)
  }
}

function refreshParkedStill(tile: Tile) {
  if (tile.docked.value || tile.lease.status.value !== 'ready') return
  const frame = tile.lease.backdrop.src.value ? 'parked' : 'parked-fallback'
  void tile.lease.backdrop
    .prepare(
      () =>
        tile.lease.isCurrent() &&
        !tile.docked.value &&
        !tile.placed.value &&
        tile.lease.status.value === 'ready',
      () => tile.lease.session.captureFrame(frame)
    )
    .catch(() => undefined)
}

function watchBackdrop(tile: Tile) {
  const STILL_DELAY_MS = 250
  const still = useTimeoutFn(
    () => {
      const revision = tile.requested
      void tile.lease.backdrop
        .prepare(
          () =>
            tile.lease.isCurrent() &&
            !tile.docked.value &&
            tile.placed.value &&
            revision === tile.requested &&
            tile.lease.status.value === 'ready'
        )
        .catch(() => undefined)
    },
    STILL_DELAY_MS,
    { immediate: false }
  )
  watch(
    [
      tile.placed,
      tile.lease.status,
      () => tile.props.browser.width,
      () => tile.props.browser.height,
      () => tile.props.presentationTarget
    ],
    () => {
      if (
        !tile.props.presentationTarget &&
        tile.placed.value &&
        tile.lease.status.value === 'ready'
      )
        still.start()
      else still.stop()
    }
  )
  watch(tile.failed, (isFailed) => {
    if (isFailed) tile.props.drag.stop(tile.props.browser.id)
  })
}

function togglePicker(tile: Tile) {
  void tile.props.drag.toggle(tile.props.browser.id, tile.lease.session, () =>
    tile.body.value?.getBoundingClientRect()
  )
}
