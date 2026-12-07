<script setup lang="ts">
import { ToastProvider, ToastViewport } from 'reka-ui'

import { useI18n } from '@open-pencil/vue/i18n'

import {
  persistentToastAction,
  toast,
  toastDuration,
  usePresentationToastTarget
} from '@/app/shell/ui'
import ExternalLink from '@/components/links/ExternalLink.vue'
import AppToast from '@/components/ui/feedback/AppToast.vue'

const { common, settings } = useI18n()
const presentation = usePresentationToastTarget()
</script>

<template>
  <ToastProvider swipe-direction="up">
    <AppToast
      v-for="t in toast.toasts.value"
      :key="t.id"
      :message="t.message"
      :variant="t.variant"
      :count="t.count"
      :progress="t.progress"
      :progress-label="t.progressLabel"
      :action-label="t.action?.label"
      :duration="toastDuration(t)"
      :copyable="t.variant !== 'default'"
      :dismissible="persistentToastAction(t)"
      :copy-label="common.copyMessage"
      :copied-label="common.copiedExclamation"
      :close-label="common.close"
      @close="toast.remove(t.id)"
      @action="t.action && 'run' in t.action && t.action.run()"
    >
      <template v-if="t.action && 'href' in t.action" #action="{ class: actionClass }">
        <ExternalLink :href="t.action.href" :ui="{ base: `${actionClass} text-inherit` }">
          {{ t.action.label }}
        </ExternalLink>
      </template>
    </AppToast>
    <Teleport :to="presentation ?? 'body'" :disabled="!presentation">
      <ToastViewport
        :label="`${settings.notifications} (F8)`"
        class="left-1/2 z-[9999] flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 flex-col items-center gap-1.5"
        :class="
          presentation
            ? 'absolute top-6'
            : 'fixed top-[calc(var(--workspace-header-height,0px)+0.5rem)]'
        "
      />
    </Teleport>
  </ToastProvider>
</template>
