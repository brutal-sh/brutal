<script setup lang="ts">
import { IS_TAURI } from '@open-pencil/core/constants'
import { shortcutPlatform } from '@open-pencil/vue/editor/commands'

import {
  aiSetupDialogOpen,
  aiSetupEntry,
  aiSetupOffersTour,
  closeAISetup
} from '@/app/ai/models/settings/onboarding/dialog'
import { openTour } from '@/app/demo/document'
import { openSettingsDialog } from '@/app/settings/dialog'
import { AppDialogRoot } from '@/components/ui/dialog'
import { setupDialog } from '@/theme/settings/ai-setup/flow'

import AISetupFlow from './AISetupFlow.vue'

const macDesktop = IS_TAURI && shortcutPlatform() === 'mac'

function onOpenChange(open: boolean): void {
  if (!open) closeAISetup()
}

function openAdvancedSettings(): void {
  closeAISetup()
  openSettingsDialog('ai')
}

/** The tour opens in a tab of its own; AI stays one click away in Settings. */
function takeTour(): void {
  closeAISetup()
  openTour().catch((error: unknown) => {
    console.error('[Tour] Could not open the tour:', error)
  })
}
</script>

<template>
  <AppDialogRoot
    :open="aiSetupDialogOpen"
    size="md"
    :data-macos="macDesktop || undefined"
    :ui="setupDialog"
    data-test-id="ai-setup-dialog"
    @update:open="onOpenChange"
  >
    <AISetupFlow
      :entry="aiSetupEntry"
      :offers-tour="aiSetupOffersTour"
      @close="closeAISetup"
      @advanced="openAdvancedSettings"
      @tour="takeTour"
    />
  </AppDialogRoot>
</template>
