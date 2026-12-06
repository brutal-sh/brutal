<script setup lang="ts">
import {
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuItemIndicator,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger
} from 'reka-ui'
import { ref } from 'vue'

import IconButton from '@/components/ui/button/IconButton.vue'
import { useMenuUI } from '@/components/ui/menu/menu'
import MenuScrollArea from '@/components/ui/menu/MenuScrollArea.vue'

const { name, placed, canReveal, failed, picking, pickerDisabled } = defineProps<{
  name: string
  placed: boolean
  canReveal: boolean
  failed: boolean
  picking: boolean
  pickerDisabled: boolean
  sidebarAvailable: boolean
  addressEditable: boolean
}>()
const emit = defineEmits<{
  reveal: []
  openSidebar: []
  present: []
  editAddress: []
  navigate: [action: 'back' | 'forward' | 'reload']
  picker: [armed: boolean]
}>()
const open = ref(false)
const wasPlaced = ref(false)
const wasPicking = ref(false)
const couldReveal = ref(false)
const menu = useMenuUI({ label: 'max-w-60 wrap-anywhere' })

function setOpen(value: boolean) {
  // The portal parks native guests while it is open. Keep the actions available at entry.
  if (value) {
    wasPlaced.value = placed
    wasPicking.value = picking
    couldReveal.value = canReveal
  }
  open.value = value
}
</script>

<template>
  <DropdownMenuRoot :open="open" @update:open="setOpen">
    <DropdownMenuTrigger as-child>
      <IconButton label="More browser actions" class="shrink-0">
        <icon-lucide-ellipsis class="size-3.5" />
      </IconButton>
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent align="end" :side-offset="4" :class="menu.content">
        <MenuScrollArea>
          <DropdownMenuLabel :class="menu.label">{{ name }}</DropdownMenuLabel>
          <DropdownMenuItem
            v-if="sidebarAvailable"
            :class="menu.item"
            @select="emit('openSidebar')"
          >
            Open in sidebar
          </DropdownMenuItem>
          <DropdownMenuItem :class="menu.item" @select="emit('present')">
            Present browser
          </DropdownMenuItem>
          <template v-if="wasPlaced">
            <DropdownMenuCheckboxItem
              :class="menu.item"
              :model-value="wasPicking"
              :disabled="pickerDisabled"
              @select="emit('picker', !wasPicking)"
            >
              Drag an element to the canvas
              <DropdownMenuItemIndicator>
                <icon-lucide-check :class="menu.icon" />
              </DropdownMenuItemIndicator>
            </DropdownMenuCheckboxItem>
            <DropdownMenuItem :class="menu.item" @select="emit('navigate', 'back')">
              Go back
            </DropdownMenuItem>
            <DropdownMenuItem :class="menu.item" @select="emit('navigate', 'forward')">
              Go forward
            </DropdownMenuItem>
            <DropdownMenuItem
              v-if="addressEditable"
              :class="menu.item"
              @select="emit('editAddress')"
            >
              Edit browser address
            </DropdownMenuItem>
            <DropdownMenuItem :class="menu.item" @select="emit('navigate', 'reload')">
              {{ failed ? 'Retry failed browser page' : 'Reload browser' }}
            </DropdownMenuItem>
          </template>
          <DropdownMenuItem
            v-if="!wasPlaced || couldReveal"
            :class="menu.item"
            @select="emit('reveal')"
          >
            Bring browser into view
          </DropdownMenuItem>
        </MenuScrollArea>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>
