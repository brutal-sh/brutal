import { computed, inject, ref, nextTick, useTemplateRef, watch } from 'vue'

import { useViewportKind } from '@open-pencil/vue/editor/viewport-kind'

import { shouldSubmitBrowserAddress } from '@/app/browser-preview/address-input'
import { presentBrowsers } from '@/app/browser-preview/canvas/presentation'
import { openCanvasBrowserSidebarKey } from '@/app/browser-preview/context'
import { hasPreviewOverlay } from '@/app/browser-preview/dock'
import { previewInputURL } from '@/app/browser-preview/schema'
import { appPreferences } from '@/app/settings/preferences/store'
import { toast } from '@/app/shell/ui'
import type AppInput from '@/components/ui/input/AppInput.vue'

import { bringBrowserIntoView } from './useCanvasBrowserLayout'
import type { Tile } from './useCanvasBrowserTile'

export function useCanvasBrowserControls(tile: Tile) {
  const openSidebar = inject(openCanvasBrowserSidebarKey, undefined)
  const { isMobile } = useViewportKind()
  const canOpenSidebar = computed(() => !!openSidebar && !isMobile.value && !tile.docked.value)
  function navigate(action: 'back' | 'forward' | 'reload') {
    tile.stillRevision++
    tile.pickerAfterMenu = false
    tile.props.drag.stop(tile.props.browser.id)
    tile.error.value = ''
    void tile.lease.session.action(action).catch((reason: unknown) => {
      tile.error.value = String(reason)
    })
  }

  function revealFromHeader() {
    if (bringBrowserIntoView(tile)) tile.props.canvas.focus({ preventScroll: true })
  }

  function openBrowserInSidebar() {
    tile.pickerAfterMenu = false
    tile.props.drag.stop(tile.props.browser.id)
    openSidebar?.(tile.props.browser.id)
  }

  function toggleBrowser() {
    tile.pickerAfterMenu = false
    if (!tile.lease.live.value && appPreferences.value.browser.autoFrameOnOpen)
      bringBrowserIntoView(tile)
    tile.lease.takeInitialWorktreeReveal()
    tile.lease.live.value = !tile.lease.live.value
  }

  function presentBrowser() {
    tile.store.select([tile.props.browser.id])
    presentBrowsers(tile.store)
  }

  return {
    canOpenSidebar,
    navigate,
    revealFromHeader,
    openBrowserInSidebar,
    toggleBrowser,
    presentBrowser,
    bringBrowserIntoView: () => bringBrowserIntoView(tile)
  }
}

export function useCanvasBrowserStill(tile: Tile) {
  const attachingStill = ref(false)
  const canAttachStill = computed(
    () =>
      tile.activeStore.value === tile.store &&
      !tile.docked.value &&
      tile.store.state.selectedIds.size === 1 &&
      tile.store.state.selectedIds.has(tile.props.browser.id) &&
      !tile.local.value &&
      tile.lease.live.value &&
      tile.placed.value &&
      tile.lease.status.value === 'ready' &&
      !tile.props.suspended
  )
  watch([canAttachStill, () => tile.store.state.currentPageId], () => tile.stillRevision++, {
    flush: 'sync'
  })

  async function attachBrowserStill() {
    if (
      !canAttachStill.value ||
      attachingStill.value ||
      hasPreviewOverlay() ||
      !tile.lease.isCurrent()
    )
      return
    const revision = tile.stillRevision
    const name = `${tile.props.browser.name || 'Browser'}.png`
    const isCurrent = () =>
      !tile.disposed &&
      tile.lease.isCurrent() &&
      revision === tile.stillRevision &&
      canAttachStill.value &&
      !hasPreviewOverlay()
    attachingStill.value = true
    try {
      await tile.store.chatDraft.addCapturedImage(
        async () =>
          new File([await tile.lease.session.captureFrame('attachment')], name, {
            type: 'image/png'
          }),
        isCurrent,
        toast.error
      )
    } finally {
      attachingStill.value = false
    }
  }

  return { attachingStill, canAttachStill, attachBrowserStill }
}

function useTitleAddress(tile: Tile) {
  const hoveringTitle = ref(false)
  const titleAddress = ref(tile.props.browser.url)
  watch(
    [
      hoveringTitle,
      () => tile.props.browser.url,
      tile.lease.status,
      tile.placed,
      tile.docked,
      tile.activeStore
    ],
    async ([hovering, startURL, , visible, inSidebar, owner], _, onCleanup) => {
      titleAddress.value = startURL
      // Read the native location only for the tile whose title is being inspected.
      if (!hovering || !visible || inSidebar || owner !== tile.store || !tile.lease.isCurrent())
        return
      let current = true
      onCleanup(() => {
        current = false
      })
      const url = await tile.lease.session.location().catch(() => undefined)
      if (current && url && tile.lease.isCurrent()) titleAddress.value = url
    }
  )

  return { hoveringTitle, titleAddress }
}

export function useCanvasBrowserAddress(tile: Tile) {
  const addressDraft = ref<string | number>(tile.props.browser.url)
  const addressField = useTemplateRef<InstanceType<typeof AppInput>>('addressField')
  async function editBrowserAddress() {
    if (tile.local.value || tile.docked.value || !tile.lease.live.value || tile.disposed) return
    tile.pickerAfterMenu = false
    tile.props.drag.stop(tile.props.browser.id)
    let url = tile.props.browser.url
    try {
      url = (await tile.lease.session.location()) ?? url
    } catch (reason) {
      if (!tile.disposed) console.warn('[Canvas browser] Could not read the address', reason)
    }
    if (tile.disposed || tile.docked.value || !tile.lease.isCurrent()) return
    addressDraft.value = url
    tile.editingAddress.value = true
    await nextTick()
    addressField.value?.focus({ preventScroll: true })
    addressField.value?.select()
  }

  function finishAddressEdit() {
    tile.editingAddress.value = false
    tile.props.canvas.focus({ preventScroll: true })
  }

  return {
    addressDraft,
    editBrowserAddress,
    finishAddressEdit,
    ...useTitleAddress(tile),
    submitBrowserAddress: (event: KeyboardEvent) =>
      submitBrowserAddress(tile, event, addressDraft.value, finishAddressEdit)
  }
}

async function submitBrowserAddress(
  tile: Tile,
  event: KeyboardEvent,
  draft: string | number,
  finishAddressEdit: () => void
) {
  if (!shouldSubmitBrowserAddress(event)) return
  event.preventDefault()
  event.stopPropagation()
  const address = String(draft).trim()
  if (!address) {
    finishAddressEdit()
    return
  }

  try {
    const target = previewInputURL(address, appPreferences.value.browser.searchEngine)
    if (tile.disposed || tile.docked.value || !tile.lease.isCurrent()) return
    tile.stillRevision++
    finishAddressEdit()
    tile.error.value = ''
    await tile.lease.session.navigate(target)
  } catch (reason) {
    if (!tile.disposed && tile.lease.isCurrent()) {
      toast.error(reason instanceof Error ? reason.message : String(reason))
    }
  }
}
