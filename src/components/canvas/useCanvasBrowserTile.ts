import { computed, ref, shallowRef, useTemplateRef } from 'vue'

import type { ViewportTransform } from '@open-pencil/core/geometry'
import { isDocumentRelativeBrowserAddress } from '@open-pencil/scene-graph/plugin-data'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import type { CanvasBrowserPlacement } from '@/app/browser-preview/canvas/layers'
import type { PreviewPreset } from '@/app/browser-preview/schema'
import { useActiveEditorStoreRef, useEditorStore } from '@/app/editor/active-store'

import type { useCanvasBrowserDrag } from './useCanvasBrowserDrag'

export interface TileProps {
  browser: Rect & { id: string; name: string; url: string }
  canvas: HTMLCanvasElement
  view: ViewportTransform
  suspended: boolean
  chromeGeometry: { viewport: Rect; obstacles: Rect[]; notifications: Rect[] }
  drag: ReturnType<typeof useCanvasBrowserDrag>
  readOnly: boolean
  presentationTarget?: HTMLElement
  presentationSuspended: boolean
}

export type Tile = ReturnType<typeof useCanvasBrowserTile>

export function useCanvasBrowserTile(props: TileProps) {
  const store = useEditorStore()
  const activeStore = useActiveEditorStoreRef()
  const lease = store.canvasBrowsers.acquire(props.browser.id, props.browser.url)
  const { focusedId } = store.canvasBrowsers
  const docked = computed(() => store.canvasBrowsers.sidebar.value?.id === props.browser.id)
  const ownsPlacement = () => lease.isCurrent() && !docked.value
  const error = ref('')
  const failed = computed(() => lease.status.value === 'failed')
  const appliedPlacement = shallowRef<CanvasBrowserPlacement | null>(null)
  const placed = computed(() => appliedPlacement.value !== null)

  return {
    props,
    store,
    activeStore,
    lease,
    focusedId,
    docked,
    ownsPlacement,
    error,
    failed,
    appliedPlacement,
    placed,
    body: useTemplateRef<HTMLElement>('body'),
    presentationBody: useTemplateRef<HTMLElement>('presentationBody'),
    preset: ref<PreviewPreset['value']>('desktop'),
    local: computed(() => isDocumentRelativeBrowserAddress(props.browser.url)),
    editingAddress: ref(false),
    disposed: false,
    pickerAfterMenu: false,
    stillRevision: 0,
    requested: 0
  }
}
