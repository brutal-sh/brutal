<script setup lang="ts">
import { watch } from 'vue'

import {
  CANVAS_BROWSER_MIN_WIDTH,
  CANVAS_BROWSER_HEADER_HEIGHT
} from '@/app/browser-preview/canvas/viewport'
import AppButton from '@/components/ui/button/AppButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import Tip from '@/components/ui/overlay/Tip.vue'

import CanvasBrowserPresentationView from './CanvasBrowserPresentationView.vue'
import CanvasBrowserTileMenu from './CanvasBrowserTileMenu.vue'
import {
  useCanvasBrowserAddress,
  useCanvasBrowserControls,
  useCanvasBrowserStill
} from './useCanvasBrowserControls'
import { useCanvasBrowserInteraction } from './useCanvasBrowserInteraction'
import { useCanvasBrowserLayout, useCanvasBrowserReveal } from './useCanvasBrowserLayout'
import { useCanvasBrowserSync } from './useCanvasBrowserSync'
import { useCanvasBrowserTile, type TileProps } from './useCanvasBrowserTile'

const REVEAL_BUTTON_WIDTH = 32

const { ...props } = defineProps<TileProps>()
const emit = defineEmits<{ stopPresentation: [] }>()

const tile = useCanvasBrowserTile(props)
const { lease, placed, docked, failed, error, preset, local, editingAddress } = tile
const { live, status, session, backdrop, permissionError } = lease

const {
  navigate,
  canOpenSidebar,
  openBrowserInSidebar,
  toggleBrowser,
  presentBrowser,
  revealFromHeader,
  bringBrowserIntoView
} = useCanvasBrowserControls(tile)
const {
  addressDraft,
  editBrowserAddress,
  finishAddressEdit,
  hoveringTitle,
  titleAddress,
  submitBrowserAddress
} = useCanvasBrowserAddress(tile)
const { canAttachStill, attachBrowserStill, attachingStill } = useCanvasBrowserStill(tile)
const layout = useCanvasBrowserLayout(tile)
const { style, headerStyle, headerWidth, compact, revealOnly, roomForContextAction } = layout
const interaction = useCanvasBrowserInteraction(tile, () => emit('stopPresentation'))
const { parkedAfterFocusSwitch, wakeParkedBrowser } = interaction
const reveal = useCanvasBrowserReveal(tile, layout, parkedAfterFocusSwitch, canAttachStill)
const { canReveal, revealFromLeadingEdge, showInlineReveal } = reveal
const { togglePicker, setPickerFromMenu } = useCanvasBrowserSync(tile, layout, reveal, interaction)
let openedLocalForPresentation = false
watch(
  () => props.presentationTarget,
  (target, previousTarget) => {
    if (!target && previousTarget) {
      if (openedLocalForPresentation) live.value = false
      openedLocalForPresentation = false
      preset.value = 'desktop'
    }
  }
)
function openPresentationHTML() {
  openedLocalForPresentation = true
  live.value = true
}
</script>

<template>
  <Teleport v-if="presentationTarget" :to="presentationTarget">
    <CanvasBrowserPresentationView
      v-model:preset="preset"
      :name="browser.name"
      :url="browser.url"
      :session="session"
      :status="status"
      :placed="placed"
      :error="permissionError || error"
      @navigate="navigate"
    >
      <div
        ref="presentationBody"
        class="relative flex min-h-0 flex-1 items-center justify-center bg-canvas"
        :aria-busy="status === 'loading' && (!local || live)"
      >
        <AppButton v-if="local && !live" size="sm" @click="openPresentationHTML">
          Open local HTML
        </AppButton>
      </div>
    </CanvasBrowserPresentationView>
  </Teleport>
  <div
    v-else-if="
      browser.width * view.zoom >= CANVAS_BROWSER_MIN_WIDTH &&
      browser.height * view.zoom > CANVAS_BROWSER_HEADER_HEIGHT
    "
    class="pointer-events-none absolute overflow-hidden rounded-md border border-island-border"
    :style="style"
  >
    <div
      v-if="headerWidth >= REVEAL_BUTTON_WIDTH"
      class="pointer-events-auto flex items-center gap-1 bg-panel px-2 data-[compact=true]:px-1 [&_[data-slot=icon-button]]:shrink-0"
      :data-compact="compact"
      :style="headerStyle"
    >
      <IconButton
        v-if="revealOnly && !docked"
        label="Bring browser into view"
        size="sm"
        @click="revealFromHeader"
      >
        <icon-lucide-scan class="size-3.5" />
      </IconButton>
      <div
        v-else-if="editingAddress"
        class="min-w-0 flex-1"
        data-editor-input-surface
        @keydown.esc.stop.prevent="finishAddressEdit"
      >
        <AppInput
          ref="addressField"
          v-model="addressDraft"
          :aria-label="`Address for ${browser.name}`"
          class="w-full"
          autocapitalize="off"
          spellcheck="false"
          @blur="editingAddress = false"
          @enter="submitBrowserAddress"
        />
      </div>
      <template v-else-if="!revealOnly">
        <Tip :label="compact ? `${browser.name} (${titleAddress})` : titleAddress">
          <span
            class="min-w-0 flex-1 truncate text-xs"
            @pointerenter="hoveringTitle = true"
            @pointerleave="hoveringTitle = false"
            @dblclick="presentBrowser"
            >{{ browser.name }}</span
          >
        </Tip>
        <IconButton
          v-if="showInlineReveal"
          label="Bring browser into view"
          size="sm"
          :class="{ '-order-1': revealFromLeadingEdge }"
          @click="revealFromHeader"
        >
          <icon-lucide-scan class="size-3.5" />
        </IconButton>
        <template v-if="!compact && !docked && live && placed">
          <IconButton
            v-if="!local"
            label="Edit browser address"
            size="sm"
            @click="editBrowserAddress"
          >
            <icon-lucide-search class="size-3.5" />
          </IconButton>
          <IconButton
            label="Drag an element to the canvas"
            size="sm"
            toggle
            :active="drag.activeId.value === browser.id"
            :disabled="readOnly || failed"
            @click="togglePicker"
          >
            <icon-lucide-mouse-pointer-square-dashed class="size-3.5" />
          </IconButton>
          <IconButton label="Go back" size="sm" @click="navigate('back')">
            <icon-lucide-arrow-left class="size-3.5" />
          </IconButton>
          <IconButton label="Go forward" size="sm" @click="navigate('forward')">
            <icon-lucide-arrow-right class="size-3.5" />
          </IconButton>
          <button
            v-if="failed"
            type="button"
            class="shrink-0 rounded px-2 py-0.5 text-xs text-error hover:bg-accent"
            aria-label="Retry failed browser page"
            @click="navigate('reload')"
          >
            Retry
          </button>
          <IconButton v-else label="Reload browser" size="sm" @click="navigate('reload')">
            <icon-lucide-rotate-cw class="size-3.5" />
          </IconButton>
        </template>
        <IconButton
          v-if="!compact && canOpenSidebar"
          label="Open in sidebar"
          size="sm"
          @click="openBrowserInSidebar"
        >
          <icon-lucide-panel-right-open class="size-3.5" />
        </IconButton>
        <span v-if="docked" class="shrink-0 text-xs text-muted">In sidebar</span>
        <IconButton
          v-if="canAttachStill && roomForContextAction"
          label="Attach browser still to Chat"
          size="sm"
          :disabled="attachingStill"
          @click="attachBrowserStill"
        >
          <icon-lucide-image-plus class="size-3.5" />
        </IconButton>
        <CanvasBrowserTileMenu
          v-if="compact && !docked && (live || canOpenSidebar)"
          :name="browser.name"
          :placed="placed"
          :can-reveal="canReveal"
          :sidebar-available="canOpenSidebar"
          :address-editable="!local"
          @open-sidebar="openBrowserInSidebar"
          @present="presentBrowser"
          @edit-address="editBrowserAddress"
          :failed="failed"
          :picking="drag.activeId.value === browser.id"
          :picker-disabled="readOnly || failed"
          @reveal="bringBrowserIntoView"
          @navigate="navigate"
          @picker="setPickerFromMenu"
        />
        <IconButton
          v-if="compact && !docked"
          :label="live ? 'Pause' : 'Open browser'"
          class="shrink-0"
          @click="toggleBrowser"
        >
          <icon-lucide-pause v-if="live" class="size-3.5" />
          <icon-lucide-play v-else class="size-3.5" />
        </IconButton>
        <button
          v-else-if="!docked"
          type="button"
          class="shrink-0 rounded px-2 py-0.5 text-xs hover:bg-accent"
          @click="toggleBrowser"
        >
          {{ live ? 'Pause' : 'Open browser' }}
        </button>
      </template>
    </div>
    <div
      ref="body"
      class="absolute inset-x-0 bottom-0"
      :style="{ top: `${CANVAS_BROWSER_HEADER_HEIGHT}px` }"
    >
      <img
        v-if="!placed && backdrop.src.value"
        :src="backdrop.src.value"
        alt=""
        draggable="false"
        class="absolute inset-0 size-full object-fill"
      />
      <button
        v-if="parkedAfterFocusSwitch && !placed && !suspended && !docked"
        type="button"
        class="group/resume-browser pointer-events-auto absolute inset-0 grid cursor-pointer place-items-center overflow-hidden rounded-sm p-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
        :aria-label="`Resume ${browser.name}`"
        data-editor-input-surface
        @pointerdown.stop
        @click.stop.left.exact="wakeParkedBrowser"
      >
        <span
          :data-has-still="!!backdrop.src.value"
          class="pointer-events-none max-w-full truncate rounded-md border border-island-border bg-panel px-2 py-1 text-xs text-panel-foreground data-[has-still=true]:opacity-0 group-hover/resume-browser:data-[has-still=true]:opacity-100 group-focus-visible/resume-browser:data-[has-still=true]:opacity-100"
        >
          Resume browser
        </span>
      </button>
      <p v-if="permissionError || error" role="status" class="m-2 text-xs text-muted">
        {{ permissionError || error }}
      </p>
    </div>
  </div>
</template>
