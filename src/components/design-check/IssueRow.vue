<script setup lang="ts">
import { computed } from 'vue'

import { useDesignCheckMessages } from '@open-pencil/vue/i18n'

import { contrastReviewMessage, ruleHelp } from '@/app/editor/design-check/format'
import { formatNumber } from '@/app/i18n/number'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppCheckbox from '@/components/ui/toggle/AppCheckbox.vue'

import type { IssueRowView } from './types'
import { designCheck } from './ui'

const {
  row,
  selecting = false,
  checked = false
} = defineProps<{
  row: IssueRowView
  selecting?: boolean
  checked?: boolean
}>()
const emit = defineEmits<{
  open: []
  hover: [hovered: boolean]
  fix: []
  check: [checked: boolean]
}>()

const messages = useDesignCheckMessages()
const styles = designCheck()
const contrast = computed(() => {
  const action = row.action
  const fix = action?.request.fix
  if (fix?.kind !== 'adjust-text-contrast') return null
  return {
    color: fix.color,
    background: fix.background,
    ratio: formatNumber(Math.floor(fix.ratio * 100) / 100),
    label: messages.value.contrastApplyColor({ color: fix.color })
  }
})
const review = computed(() => {
  if (row.action || row.missing) return null
  return (
    contrastReviewMessage(row.issue, messages.value) ??
    ruleHelp(row.issue.ruleId, messages.value) ??
    row.issue.suggest ??
    messages.value.reviewIssueManually
  )
})
</script>

<template>
  <!-- The row and its fix are sibling buttons: interactive controls must not nest. -->
  <li
    :class="styles.rowItem()"
    @mouseenter="emit('hover', true)"
    @mouseleave="emit('hover', false)"
    @focusin="emit('hover', true)"
    @focusout="emit('hover', false)"
  >
    <AppCheckbox
      v-if="selecting"
      tabindex="0"
      :class="styles.rowCheckbox()"
      :ariaLabel="messages.selectFinding({ layer: row.layerName })"
      :model-value="checked"
      @update:model-value="emit('check', $event)"
    />
    <button
      type="button"
      :data-issue-id="row.issue.id"
      :data-node-id="row.issue.nodeId"
      :data-selected="row.selected ? '' : undefined"
      :data-missing="row.missing ? '' : undefined"
      :aria-current="row.selected ? 'true' : undefined"
      tabindex="0"
      :class="styles.row()"
      @click="emit('open')"
    >
      <component :is="row.layerIcon" :class="styles.rowIcon()" aria-hidden="true" />
      <span :class="styles.rowName()">{{
        row.missing ? messages.missingLayer : row.layerName
      }}</span>
      <span v-if="row.hidden" :class="styles.rowTag()">{{ messages.hiddenLayer }}</span>
      <span v-if="row.pageLabel" :class="styles.rowTag()" data-slot="page">{{
        row.pageLabel
      }}</span>
      <span v-if="row.detail" :class="styles.rowDetail()">
        <span
          v-if="row.swatch?.kind === 'color'"
          :class="styles.swatch()"
          :style="{ backgroundColor: row.swatch.color }"
          aria-hidden="true"
        />
        <span
          v-else-if="row.swatch?.kind === 'contrast'"
          :class="styles.contrastSwatch()"
          :style="{ backgroundColor: row.swatch.background, color: row.swatch.foreground }"
          data-contrast-sample
          aria-hidden="true"
        >
          Aa
        </span>
        <span :class="styles.rowDetailText()">{{ row.detail }}</span>
      </span>
    </button>
    <div v-if="contrast" :class="styles.contrastReview()" data-contrast-preview>
      <span
        :class="styles.contrastSwatch()"
        :style="{ backgroundColor: contrast.background, color: contrast.color }"
        aria-hidden="true"
      >
        Aa
      </span>
      <span>{{ messages.contrastPreviewRatio({ ratio: contrast.ratio }) }}</span>
      <button type="button" tabindex="0" :class="styles.contrastApply()" @click="emit('fix')">
        {{ contrast.label }}
      </button>
    </div>
    <div v-else-if="row.action" :class="styles.rowReview()">
      <AppButton
        variant="outline"
        color="primary"
        size="xs"
        tabindex="0"
        :class="styles.rowActionLabel()"
        @click="emit('fix')"
      >
        {{ row.action.label }}
      </AppButton>
    </div>
    <div v-else-if="review" :class="styles.rowReview()">
      <span>{{ review }}</span>
      <AppButton variant="outline" size="xs" tabindex="0" @click="emit('open')">
        {{ messages.reviewSelectLayer }}
      </AppButton>
    </div>
  </li>
</template>
