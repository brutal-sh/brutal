<script setup lang="ts">
import { usePanelMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { stepCanvasZoom } from '@/app/editor/canvas/zoom'
import IconButton from '@/components/ui/button/IconButton.vue'

import CanvasPageMenu from './CanvasPageMenu.vue'
import ZoomDropdown from './ZoomDropdown.vue'

const store = useEditorStore()
const panels = usePanelMessages()
</script>

<template>
  <div
    data-canvas-obstacle
    class="flex items-center gap-1 rounded-[20px] border border-island-border bg-panel p-0.5"
  >
    <div
      v-if="
        store.state.componentReturn &&
        store.state.selectedIds.has(store.state.componentReturn.mainId)
      "
      class="flex items-center gap-0.5 border-r border-island-border pr-1"
    >
      <IconButton
        :label="panels.returnToInstance"
        size="sm"
        @click="store.returnToComponentInstance()"
      >
        <icon-lucide-arrow-left class="size-4" />
      </IconButton>
      <IconButton
        :label="panels.dismissReturnToInstance"
        size="sm"
        @click="store.dismissComponentReturn()"
      >
        <icon-lucide-x class="size-4" />
      </IconButton>
    </div>
    <CanvasPageMenu />
    <IconButton label="Zoom out" size="sm" @click="stepCanvasZoom(store, 'out')">
      <icon-lucide-minus class="size-4" />
    </IconButton>
    <ZoomDropdown canvas />
    <IconButton label="Zoom in" size="sm" @click="stepCanvasZoom(store, 'in')">
      <icon-lucide-plus class="size-4" />
    </IconButton>
  </div>
</template>
