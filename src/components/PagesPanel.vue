<script setup lang="ts">
import { getReorderDestinationIndex } from '@atlaskit/pragmatic-drag-and-drop-hitbox/util/get-reorder-destination-index'
import { useEventListener } from '@vueuse/core'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuPortal,
  ContextMenuRoot,
  ContextMenuTrigger
} from 'reka-ui'
import { tv } from 'tailwind-variants'
import { computed, onScopeDispose, ref, shallowRef, watch, type ComponentPublicInstance } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'
import { useInlineRename } from '@open-pencil/vue/editor/inline-rename'
import { usePageMessages, usePanelMessages } from '@open-pencil/vue/i18n'
import { PageListRoot } from '@open-pencil/vue/primitives/PageList'

import { useActiveEditorStoreRef, useEditorStore } from '@/app/editor/active-store'
import { createTextClipboard } from '@/app/editor/clipboard/text'
import { notificationMessages } from '@/app/i18n/notifications'
import { presenceByPage } from '@/app/presence/registry'
import { appPreferences } from '@/app/settings/preferences/store'
import { toast } from '@/app/shell/ui'
import PageIssueBadge from '@/components/design-check/PageIssueBadge.vue'
import PagePresenceHover from '@/components/presence/PagePresenceHover.vue'
import PresenceMarkers from '@/components/presence/PresenceMarkers.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import { useMenuUI } from '@/components/ui/menu/menu'
import MenuScrollArea from '@/components/ui/menu/MenuScrollArea.vue'
import pageListTheme from '@/theme/page-list'

type PageItem = Pick<SceneNode, 'id' | 'name' | 'childIds'>

interface PageDrop {
  pageId: string
  position: 'before' | 'after'
}

interface PageDrag {
  pageId: string
  pointerId: number
  handle: HTMLElement
  originY: number
}

const PAGE_DRAG_THRESHOLD = 4

interface PageActions {
  rename: (pageId: string, name: string) => void
  move: (pageId: string, index: number) => void
}

const store = useEditorStore()
const rename = useInlineRename((id, name) => {
  if (!store.state.readOnly) pageActions.value?.rename(id, name)
})
const panels = usePanelMessages()
const pageMessages = usePageMessages()
const copyText = createTextClipboard()
const menuCls = useMenuUI({
  content: 'min-w-36',
  item: 'justify-start gap-2'
})
const pageListStyles = tv(pageListTheme)
const baseStyles = pageListStyles()

const storeRef = useActiveEditorStoreRef()
const selectedPageIds = ref(new Set<string>())
const selectionAnchor = ref<string | null>(null)

function clearPageSelection() {
  selectedPageIds.value = new Set()
  selectionAnchor.value = null
}

watch(storeRef, clearPageSelection)
watch(
  () => store.state.readOnly,
  (readOnly) => {
    if (readOnly) rename.cancel()
  },
  { flush: 'sync' }
)

function extendPageSelection(
  pg: PageItem,
  currentPageId: string,
  event: MouseEvent | KeyboardEvent
) {
  if (event.shiftKey) {
    const pages = currentPages.value
    const index = pages.findIndex((page) => page.id === pg.id)
    const anchorId = selectionAnchor.value ?? currentPageId
    const anchor = pages.findIndex((page) => page.id === anchorId)
    if (index === -1) return
    const start = anchor === -1 ? index : anchor
    selectedPageIds.value = new Set(
      pages.slice(Math.min(start, index), Math.max(start, index) + 1).map((page) => page.id)
    )
  } else {
    const selection = new Set(selectedPageIds.value.size ? selectedPageIds.value : [currentPageId])
    if (selection.has(pg.id)) selection.delete(pg.id)
    else selection.add(pg.id)
    selectedPageIds.value = selection
    selectionAnchor.value = pg.id
  }
}

function activatePage(
  pg: PageItem,
  currentPageId: string,
  event: MouseEvent,
  switchPage: (pageId: string) => void
) {
  if (event.detail > 0 && suppressPagePointerClick) return
  if (event.metaKey || event.ctrlKey || event.shiftKey) {
    extendPageSelection(pg, currentPageId, event)
    return
  }
  clearPageSelection()
  switchPage(pg.id)
}

function selectedPagesFor(pg: PageItem) {
  if (!selectedPageIds.value.has(pg.id)) return [pg.id]
  return currentPages.value
    .filter((page) => selectedPageIds.value.has(page.id))
    .map((page) => page.id)
}

function groupCount(pg: PageItem) {
  return selectedPagesFor(pg).length
}

function preparePageMenu(pg: PageItem) {
  if (!selectedPageIds.value.has(pg.id)) clearPageSelection()
}
/** Who works on each page: people in the room and active agents. */
const pagePresence = computed(() =>
  storeRef.value ? presenceByPage(storeRef.value) : new Map<string, never[]>()
)

/** Errors and warnings per page, following the View → Design issues toggle like the markers. */
function pageIssues(pageId: string) {
  if (!appPreferences.value.designCheck.showOnCanvas) return null
  return storeRef.value?.designCheck.pages.counts.value.get(pageId) ?? null
}

const pageActions = ref<Pick<PageActions, 'rename'> | null>(null)
const currentPages = shallowRef<readonly PageItem[]>([])
const currentMovePage = shallowRef<PageActions['move'] | null>(null)
const draggingPageId = ref<string | null>(null)
const pageDrop = shallowRef<PageDrop | null>(null)
let pageDrag: PageDrag | null = null
let suppressPagePointerClick = false

useEventListener('blur', cancelPageDrag)
useEventListener('keydown', cancelPageDragOnEscape, { capture: true })
watch(storeRef, cancelPageDrag)
onScopeDispose(cancelPageDrag)

function setPageActions(renamePage: (pageId: string, name: string) => void) {
  pageActions.value = { rename: renamePage }
}

function focusPageInput(input: unknown) {
  if (input instanceof HTMLInputElement) void rename.focusInput(input)
}

function startRename(pg: PageItem, renamePage: (pageId: string, name: string) => void) {
  if (store.state.readOnly) return
  setPageActions(renamePage)
  rename.start(pg.id, pg.name)
}

async function copyPageId(pageId: string) {
  try {
    await copyText(pageId, pageMessages.value.pageId)
  } catch {
    toast.error(notificationMessages.get().clipboardAccessBlocked)
  }
}

async function runPageAction(
  pg: PageItem,
  action: (pageId: string) => Promise<unknown>,
  operation: 'duplicate' | 'delete'
) {
  const pageIds = selectedPagesFor(pg)
  try {
    if (pageIds.length === 1) {
      await action(pg.id)
    } else {
      clearPageSelection()
      if (operation === 'duplicate') await store.duplicatePages(pageIds)
      else await store.deletePages(pageIds)
    }
  } catch (error) {
    const message =
      pageMessages.value[operation === 'duplicate' ? 'duplicatePageFailed' : 'deletePageFailed']
    console.warn('[Pages]', message, error)
    toast.error(message)
  }
}

function pageDropPosition(pg: PageItem) {
  return pageDrop.value?.pageId === pg.id ? pageDrop.value.position : undefined
}

function pageStyles(pg: PageItem, currentPageId: string) {
  return pageListStyles({
    active: pg.id === currentPageId,
    selected: selectedPageIds.value.has(pg.id),
    dragging: draggingPageId.value === pg.id,
    dropPosition: pageDropPosition(pg)
  })
}

function bindPageList(
  value: Element | ComponentPublicInstance | null,
  pages: readonly PageItem[],
  movePage: PageActions['move']
) {
  if (!value) return
  currentPages.value = pages
  currentMovePage.value = movePage
}

function startPageDrag(pageId: string, event: PointerEvent, fromGrip = true) {
  const handle = event.currentTarget
  if (pageDrag || !event.isPrimary || event.button !== 0 || !(handle instanceof HTMLElement)) return

  suppressPagePointerClick = false
  if (
    !fromGrip &&
    (event.pointerType !== 'mouse' ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      store.state.readOnly ||
      currentPages.value.length < 2)
  )
    return

  if (fromGrip) event.preventDefault()
  handle.setPointerCapture(event.pointerId)
  pageDrag = { pageId, pointerId: event.pointerId, handle, originY: event.clientY }
}

function updatePageDrag(event: PointerEvent) {
  if (!pageDrag || pageDrag.pointerId !== event.pointerId) return
  if (!draggingPageId.value && Math.abs(event.clientY - pageDrag.originY) < PAGE_DRAG_THRESHOLD)
    return

  suppressPagePointerClick = true
  draggingPageId.value = pageDrag.pageId
  const viewport = event.currentTarget
  const row = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-page-id]')
  const pageId = row?.getAttribute('data-page-id')
  if (
    !row ||
    !pageId ||
    pageId === pageDrag.pageId ||
    !(viewport instanceof Element) ||
    !viewport.contains(row)
  ) {
    pageDrop.value = null
    return
  }
  const { top, height } = row.getBoundingClientRect()
  const position = event.clientY < top + height / 2 ? 'before' : 'after'
  if (pageDrop.value?.pageId !== pageId || pageDrop.value.position !== position)
    pageDrop.value = { pageId, position }
}

function finishPageDrag(event: PointerEvent) {
  if (!pageDrag || pageDrag.pointerId !== event.pointerId) return
  updatePageDrag(event)
  const sourceId = pageDrag.pageId
  const drop = pageDrop.value
  cancelPageDrag()
  if (!drop || store.state.readOnly) return

  const startIndex = currentPages.value.findIndex((pg) => pg.id === sourceId)
  const indexOfTarget = currentPages.value.findIndex((pg) => pg.id === drop.pageId)
  if (startIndex === -1 || indexOfTarget === -1) return
  const index = getReorderDestinationIndex({
    startIndex,
    indexOfTarget,
    axis: 'vertical',
    closestEdgeOfTarget: drop.position === 'before' ? 'top' : 'bottom'
  })
  if (index !== startIndex) currentMovePage.value?.(sourceId, index)
}

function cancelPageDrag() {
  if (!pageDrag) return
  const { handle, pointerId } = pageDrag
  pageDrag = null
  draggingPageId.value = null
  pageDrop.value = null
  if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId)
}

function cancelPagePointer(event: PointerEvent) {
  if (pageDrag?.pointerId === event.pointerId) cancelPageDrag()
}

function cancelPageDragOnEscape(event: KeyboardEvent) {
  if (event.code !== 'Escape' || !pageDrag) return
  event.preventDefault()
  event.stopPropagation()
  cancelPageDrag()
}

function onPageKeydown(pg: PageItem, currentPageId: string, event: KeyboardEvent) {
  if (event.code === 'Space' && (event.ctrlKey || event.metaKey || event.shiftKey)) {
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) extendPageSelection(pg, currentPageId, event)
    return
  }
  if (event.code === 'Escape' && selectedPageIds.value.size) {
    event.preventDefault()
    event.stopPropagation()
    clearPageSelection()
    return
  }
  if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
  const button = event.currentTarget
  if (!(button instanceof HTMLElement)) return

  event.preventDefault()
  event.stopPropagation()
  const bounds = button.getBoundingClientRect()
  button.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: bounds.left,
      clientY: bounds.bottom
    })
  )
}
</script>

<template>
  <PageListRoot v-slot="{ pages, currentPageId, isDivider, actions }" stable-rows>
    <div data-test-id="pages-panel" :class="baseStyles.panel()">
      <div :class="baseStyles.header()">
        <h2 data-test-id="pages-header" :class="baseStyles.title()">{{ panels.pages }}</h2>
        <IconButton
          :label="panels.addPage"
          :disabled="store.state.readOnly"
          data-test-id="pages-add"
          @click="actions.add()"
        >
          <icon-lucide-plus class="size-3.5" />
        </IconButton>
      </div>
      <div :class="baseStyles.body()">
        <div
          data-test-id="pages-scroll"
          :ref="(value) => bindPageList(value, pages, actions.move)"
          :class="baseStyles.viewport()"
          @pointermove="updatePageDrag"
          @pointerup="finishPageDrag"
          @pointercancel="cancelPagePointer"
          @lostpointercapture="cancelPagePointer"
        >
          <ContextMenuRoot v-for="(pg, index) in pages" :key="pg.id" :modal="false">
            <ContextMenuTrigger as-child>
              <div
                data-test-id="pages-row"
                :class="pageStyles(pg, currentPageId).row()"
                :data-page-id="pg.id"
                :data-active="pg.id === currentPageId || undefined"
                @contextmenu.capture="preparePageMenu(pg)"
                :data-dragging="draggingPageId === pg.id || undefined"
                :data-drop-position="pageDropPosition(pg)"
              >
                <div
                  v-if="pageDropPosition(pg) === 'before'"
                  data-test-id="pages-drop-indicator"
                  :class="pageStyles(pg, currentPageId).dropIndicator()"
                />
                <div
                  v-if="rename.editingId.value === pg.id"
                  :class="pageStyles(pg, currentPageId).renameRow()"
                >
                  <icon-lucide-file :class="pageStyles(pg, currentPageId).icon()" />
                  <input
                    :ref="focusPageInput"
                    data-test-id="pages-item-input"
                    :aria-label="pageMessages.pageNameLabel"
                    :class="pageStyles(pg, currentPageId).renameInput()"
                    :value="pg.name"
                    @blur="rename.commit(pg.id, $event)"
                    @keydown.stop="rename.onKeydown"
                  />
                </div>
                <div
                  v-else-if="isDivider(pg)"
                  data-test-id="pages-divider"
                  :class="pageStyles(pg, currentPageId).divider()"
                  @dblclick="startRename(pg, actions.rename)"
                >
                  <div :class="pageStyles(pg, currentPageId).dividerLine()" />
                  <span
                    v-if="!store.state.readOnly && pages.length > 1"
                    data-page-reorder-grip
                    aria-hidden="true"
                    :class="baseStyles.grip()"
                    @pointerdown.stop="startPageDrag(pg.id, $event)"
                    @click.stop
                    @dblclick.stop
                  >
                    <icon-lucide-grip-vertical :class="baseStyles.gripIcon()" />
                  </span>
                </div>
                <PagePresenceHover v-else :page-id="pg.id">
                  <button
                    data-test-id="pages-item"
                    aria-haspopup="menu"
                    aria-keyshortcuts="Shift+F10 Control+Space Meta+Space Shift+Space"
                    :aria-current="pg.id === currentPageId ? 'page' : undefined"
                    :aria-pressed="selectedPageIds.has(pg.id)"
                    :class="pageStyles(pg, currentPageId).item()"
                    @pointerdown="startPageDrag(pg.id, $event, false)"
                    @click="activatePage(pg, currentPageId, $event, actions.switch)"
                    @dblclick.exact="!suppressPagePointerClick && startRename(pg, actions.rename)"
                    @keydown="onPageKeydown(pg, currentPageId, $event)"
                  >
                    <icon-lucide-file :class="pageStyles(pg, currentPageId).icon()" />
                    <span :class="pageStyles(pg, currentPageId).label()">{{ pg.name }}</span>
                    <span :class="pageStyles(pg, currentPageId).trailing()">
                      <PresenceMarkers :entries="pagePresence.get(pg.id) ?? []" />
                      <PageIssueBadge :counts="pageIssues(pg.id)" />
                    </span>
                    <span
                      v-if="!store.state.readOnly && pages.length > 1"
                      data-page-reorder-grip
                      aria-hidden="true"
                      :class="baseStyles.grip()"
                      @pointerdown.stop="startPageDrag(pg.id, $event)"
                      @click.stop
                      @dblclick.stop
                    >
                      <icon-lucide-grip-vertical :class="baseStyles.gripIcon()" />
                    </span>
                  </button>
                </PagePresenceHover>
                <div
                  v-if="pageDropPosition(pg) === 'after'"
                  data-test-id="pages-drop-indicator"
                  :class="pageStyles(pg, currentPageId).dropIndicator()"
                />
              </div>
            </ContextMenuTrigger>
            <ContextMenuPortal>
              <ContextMenuContent :class="menuCls.content" :side-offset="2" align="start">
                <MenuScrollArea>
                  <ContextMenuItem
                    v-if="groupCount(pg) === 1"
                    data-test-id="pages-context-rename"
                    :class="menuCls.item"
                    :disabled="store.state.readOnly"
                    @select="startRename(pg, actions.rename)"
                  >
                    <icon-lucide-pencil :class="menuCls.icon" />
                    <span>{{ pageMessages.rename }}</span>
                  </ContextMenuItem>
                  <ContextMenuItem
                    v-if="groupCount(pg) === 1"
                    :class="menuCls.item"
                    @select="copyPageId(pg.id)"
                  >
                    <icon-lucide-hash :class="menuCls.icon" aria-hidden="true" />
                    <span>{{ pageMessages.copyPageId }}</span>
                  </ContextMenuItem>
                  <ContextMenuItem
                    v-if="groupCount(pg) === 1"
                    :class="menuCls.item"
                    :disabled="store.state.readOnly || index === 0"
                    @select="actions.move(pg.id, index - 1)"
                  >
                    <icon-lucide-arrow-up :class="menuCls.icon" aria-hidden="true" />
                    <span>{{ pageMessages.movePageUp }}</span>
                  </ContextMenuItem>
                  <ContextMenuItem
                    v-if="groupCount(pg) === 1"
                    :class="menuCls.item"
                    :disabled="store.state.readOnly || index === pages.length - 1"
                    @select="actions.move(pg.id, index + 1)"
                  >
                    <icon-lucide-arrow-down :class="menuCls.icon" aria-hidden="true" />
                    <span>{{ pageMessages.movePageDown }}</span>
                  </ContextMenuItem>
                  <ContextMenuItem
                    data-test-id="pages-context-duplicate"
                    :class="menuCls.item"
                    :disabled="store.state.readOnly"
                    @select="runPageAction(pg, actions.duplicate, 'duplicate')"
                  >
                    <icon-lucide-copy :class="menuCls.icon" aria-hidden="true" />
                    <span>
                      {{
                        groupCount(pg) === 1
                          ? pageMessages.duplicatePage
                          : pageMessages.duplicatePages({ count: groupCount(pg) })
                      }}
                    </span>
                  </ContextMenuItem>
                  <ContextMenuItem
                    data-test-id="pages-context-delete"
                    :class="menuCls.item"
                    :disabled="store.state.readOnly || pages.length <= groupCount(pg)"
                    @select="runPageAction(pg, actions.delete, 'delete')"
                  >
                    <icon-lucide-trash-2 :class="menuCls.icon" />
                    <span>
                      {{
                        groupCount(pg) === 1
                          ? pageMessages.delete
                          : pageMessages.deletePages({ count: groupCount(pg) })
                      }}
                    </span>
                  </ContextMenuItem>
                </MenuScrollArea>
              </ContextMenuContent>
            </ContextMenuPortal>
          </ContextMenuRoot>
        </div>
      </div>
    </div>
  </PageListRoot>
</template>
