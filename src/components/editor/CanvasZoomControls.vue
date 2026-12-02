<script setup lang="ts">
import { useEditorStore } from '@/app/editor/active-store'
import { stepCanvasZoom } from '@/app/editor/canvas/zoom'
import IconButton from '@/components/ui/button/IconButton.vue'

import ZoomDropdown from './ZoomDropdown.vue'

const store = useEditorStore()
</script>

<template>
  <div
    data-canvas-obstacle
    class="flex items-center gap-1 rounded-[20px] border border-island-border bg-panel p-0.5"
  >
    <IconButton label="Zoom out" size="sm" @click="stepCanvasZoom(store, 'out')">
      <icon-lucide-minus class="size-4" />
    </IconButton>
    <ZoomDropdown canvas />
    <IconButton label="Zoom in" size="sm" @click="stepCanvasZoom(store, 'in')">
      <icon-lucide-plus class="size-4" />
    </IconButton>
  </div>
</template>
