<script setup lang="ts">
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuPortal,
  ContextMenuRoot,
  ContextMenuTrigger,
  TabsList,
  TabsRoot,
  TabsTrigger
} from 'reka-ui'
import { tv } from 'tailwind-variants'
import {
  computed,
  nextTick,
  normalizeClass,
  ref,
  useTemplateRef,
  watch,
  type HTMLAttributes
} from 'vue'

import { IS_TAURI } from '@open-pencil/core/constants'
import { shortcutPlatform } from '@open-pencil/vue/editor/commands'
import { useViewportKind } from '@open-pencil/vue/editor/viewport-kind'
import { useI18n } from '@open-pencil/vue/i18n'

import { animationsEnabled } from '@/app/shell/motion'
import { useTabsStore, createTab } from '@/app/tabs'
import WorkspaceMenu from '@/components/editor/WorkspaceMenu.vue'
import PreparationIndicator from '@/components/preparation/tab/PreparationIndicator.vue'
import DocumentTabRenameDialog from '@/components/tab-bar/DocumentTabRenameDialog.vue'
import { useTabBarWidth } from '@/components/tab-bar/useTabBarWidth'
import { useTabReorder } from '@/components/tab-bar/useTabReorder'
import { useScrollOverflow } from '@/components/ui/list/useScrollOverflow'
import { useMenuUI } from '@/components/ui/menu/menu'
import Tip from '@/components/ui/overlay/Tip.vue'
import tabBarTheme, { DOCUMENT_TAB_MIN_WIDTH } from '@/theme/tab-bar'

const { files } = useI18n()
const { isMobile } = useViewportKind()
const { class: className } = defineProps<{ class?: HTMLAttributes['class'] }>()

const { tabs, activeTabId, getTabById, switchTab, moveDocumentTab, closeTab } = useTabsStore()
const macDesktop = IS_TAURI && shortcutPlatform() === 'mac'
const renameDialog = useTemplateRef('renameDialog')
const menuUI = useMenuUI({ content: 'min-w-40' })
const home = computed(() => tabs.value.find((tab) => tab.isHome))
const documents = computed(() => tabs.value.filter((tab) => !tab.isHome))
const tabBarStyles = tv(tabBarTheme)
const baseStyles = computed(() => tabBarStyles({ mobile: isMobile.value }))

const scroller = useTemplateRef<HTMLElement>('scroller')
const reorder = useTabReorder(scroller, moveDocumentTab)
const { draggingId, dropTarget } = reorder
const animatingWidth = useTabBarWidth(
  () => scroller.value,
  () => documents.value.length,
  () => animationsEnabled.value && !isMobile.value && !draggingId.value
)
const { overflowing, viewportWidth, overflowStart, overflowEnd, scrollTowardHidden } =
  useScrollOverflow(scroller, {
    smooth: animationsEnabled
  })
const compactActiveTab = computed(
  () => viewportWidth.value > 0 && viewportWidth.value < DOCUMENT_TAB_MIN_WIDTH
)
const scrollButtonSideWhileDragging = ref<boolean | null>(null)
watch(
  draggingId,
  (id) => {
    // Moving the chevron would shift the scroll strip out from under a stationary pointer.
    scrollButtonSideWhileDragging.value = id ? !overflowEnd.value : null
  },
  { flush: 'sync' }
)

// The active tab follows changes to the row width, even if the row was already overflowing.
// Browsing the hidden tabs by scrolling alone keeps the user's scroll position.
watch(
  [
    viewportWidth,
    activeTabId,
    () => tabs.value.findIndex((tab) => tab.isActive),
    overflowing,
    animatingWidth,
    draggingId
  ],
  () => {
    const row = scroller.value
    const active = row?.querySelector('[data-slot="tab-item"][data-active]')
    if (!row || !active || draggingId.value || animatingWidth.value) return

    const bounds = active.getBoundingClientRect()
    const rowBounds = row.getBoundingClientRect()
    const start = bounds.left - rowBounds.left + row.scrollLeft
    const end = start + bounds.width
    const padding = Number.parseFloat(getComputedStyle(row).scrollPaddingLeft) || 0
    const margin = Math.min(padding, Math.max(0, (row.clientWidth - bounds.width) / 2))
    const minScroll = Math.max(0, end + margin - row.clientWidth)
    const maxScroll = Math.max(0, start - margin)
    const left = Math.min(Math.max(row.scrollLeft, minScroll), maxScroll)
    if (left === row.scrollLeft) return

    // Reveal the tab before WebKit can interrupt a smooth scroll when focus changes.
    row.scrollTo({ left, behavior: 'instant' })
  },
  { flush: 'post' }
)

const modelValue = computed({
  get: () => activeTabId.value,
  set: (id: string) => switchTab(id)
})

// WebKit can restore focus to the previous tab when the window becomes active again.
async function activateKeyboardTab(event: KeyboardEvent): Promise<void> {
  const { currentTarget, target } = event
  if (!(currentTarget instanceof HTMLElement) || !(target instanceof HTMLElement)) return
  if (!event.defaultPrevented || !target.matches('[role="tab"]')) return

  // Reka cancels the navigation key and moves focus on the next tick.
  await nextTick()
  const focused = document.activeElement
  if (!(focused instanceof HTMLElement) || focused === target || !currentTarget.contains(focused))
    return
  const tabId = focused.dataset.tabId
  if (tabId) switchTab(tabId)
}

/** A new design in a tab of its own, as Figma's + does; Home stays pinned first. */
function createNewTab(event: MouseEvent): void {
  event.preventDefault()
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur()
  createTab()
}

function onMiddleClick(e: MouseEvent, tabId: string) {
  if (e.button === 1) {
    e.preventDefault()
    void closeTab(tabId)
  }
}

async function openRenameTab(id: string) {
  const tab = getTabById(id)
  if (tab) {
    await nextTick()
    renameDialog.value?.show(tab.store)
  }
}

function onClose(e: MouseEvent, tabId: string) {
  e.stopPropagation()
  void closeTab(tabId)
}
</script>

<template>
  <TabsRoot
    v-if="tabs.length > 0"
    v-model="modelValue"
    data-slot="tab-bar"
    data-tauri-drag-region
    :data-macos="macDesktop || undefined"
    activation-mode="manual"
    :class="baseStyles.root({ class: normalizeClass(className) })"
  >
    <WorkspaceMenu v-if="!isMobile" />
    <TabsList :class="baseStyles.navigation()" @keydown="activateKeyboardTab">
      <div
        v-if="home"
        :class="tabBarStyles({ active: home.isActive, home: true, mobile: isMobile }).item()"
      >
        <TabsTrigger
          :value="home.id"
          :data-tab-id="home.id"
          data-test-id="tabbar-tab"
          :class="tabBarStyles({ active: home.isActive, home: true, mobile: isMobile }).trigger()"
          :aria-label="files.home"
          :data-active="home.isActive || undefined"
        >
          <icon-lucide-house :class="baseStyles.icon()" />
        </TabsTrigger>
      </div>
      <div
        ref="scroller"
        data-slot="document-tab-scroller"
        :class="baseStyles.scroller()"
        :data-overflow-start="(!animatingWidth && overflowStart) || undefined"
        :data-overflow-end="(!animatingWidth && overflowEnd) || undefined"
        @pointermove="reorder.track"
        @pointerup="reorder.finish"
        @pointercancel="reorder.cancelPointer"
        @lostpointercapture="reorder.cancelPointer"
      >
        <div :class="baseStyles.list()">
          <ContextMenuRoot v-for="tab in documents" :key="tab.id" :modal="false">
            <ContextMenuTrigger as-child :disabled="!macDesktop">
              <div
                data-slot="tab-item"
                :data-document-tab-id="tab.id"
                :data-tab-dragging="draggingId === tab.id || undefined"
                :data-tab-drop="dropTarget?.tabId === tab.id ? dropTarget.position : undefined"
                :data-active="tab.isActive || undefined"
                :data-compact="(tab.isActive && compactActiveTab) || undefined"
                :class="tabBarStyles({ active: tab.isActive, mobile: isMobile }).item()"
                @mousedown="onMiddleClick($event, tab.id)"
              >
                <Tip :label="tab.name" side="bottom" as-child>
                  <TabsTrigger
                    :value="tab.id"
                    :data-tab-id="tab.id"
                    data-test-id="tabbar-tab"
                    :class="tabBarStyles({ active: tab.isActive, mobile: isMobile }).trigger()"
                    :data-active="tab.isActive || undefined"
                    :data-dirty="tab.isDirty || undefined"
                    @pointerdown="reorder.start($event, tab.id)"
                  >
                    <PreparationIndicator
                      v-if="tab.isPreparing"
                      :progress="tab.preparationProgress"
                    />
                    <icon-lucide-file v-else :class="baseStyles.icon()" />
                    <span :class="baseStyles.label()">{{ tab.name }}</span>
                    <Tip v-if="tab.isDirty" :label="files.unsavedChanges" side="bottom">
                      <span
                        role="img"
                        :aria-label="files.unsavedChanges"
                        :class="baseStyles.dirtyDot()"
                      />
                    </Tip>
                  </TabsTrigger>
                </Tip>
                <Tip :label="files.closeTab({ name: tab.name })" side="bottom">
                  <button
                    type="button"
                    data-test-id="tabbar-close"
                    :class="tabBarStyles({ active: tab.isActive, mobile: isMobile }).close()"
                    :data-active="tab.isActive || undefined"
                    :aria-label="files.closeTab({ name: tab.name })"
                    tabindex="-1"
                    @click="onClose($event, tab.id)"
                  >
                    <icon-lucide-x :class="baseStyles.closeIcon()" />
                  </button>
                </Tip>
              </div>
            </ContextMenuTrigger>
            <ContextMenuPortal v-if="macDesktop">
              <ContextMenuContent :class="menuUI.content">
                <ContextMenuItem
                  :class="menuUI.item"
                  :disabled="tab.isPreparing || !getTabById(tab.id)?.store.getLocalRenamePath()"
                  @select="openRenameTab(tab.id)"
                >
                  {{ files.renameTab }}
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenuPortal>
          </ContextMenuRoot>
        </div>
      </div>
    </TabsList>
    <!-- Sits beside the hidden tabs; it keeps its width when it switches sides, so the overflow never flips back.
         Pointer affordance only: arrow keys move between tabs and the active tab scrolls into view. -->
    <button
      v-if="!animatingWidth && (overflowStart || overflowEnd)"
      type="button"
      tabindex="-1"
      aria-hidden="true"
      data-test-id="tabbar-scroll"
      :class="baseStyles.scroll()"
      :data-start="(scrollButtonSideWhileDragging ?? !overflowEnd) || undefined"
      @click="scrollTowardHidden"
    >
      <icon-lucide-chevron-right v-if="overflowEnd" :class="baseStyles.scrollIcon()" />
      <icon-lucide-chevron-left v-else :class="baseStyles.scrollIcon()" />
    </button>
    <Tip :label="files.newDesign" side="bottom">
      <button
        type="button"
        data-test-id="tabbar-new"
        :aria-label="files.newDesign"
        :class="baseStyles.newTab()"
        @click="createNewTab"
      >
        <icon-lucide-plus :class="baseStyles.newIcon()" />
      </button>
    </Tip>
    <DocumentTabRenameDialog v-if="macDesktop" ref="renameDialog" />
  </TabsRoot>
</template>
