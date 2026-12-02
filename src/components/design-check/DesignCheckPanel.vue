<script setup lang="ts">
import { useEventBus } from '@vueuse/core'
import { computed, nextTick, useTemplateRef, watch } from 'vue'

import type { LintFixRequest } from '@open-pencil/core/lint'
import { useDesignCheckMessages } from '@open-pencil/vue/i18n'

import { turnOffDesignCheckRule } from '@/app/settings/preferences/apply'
import PointerIcon from '@/components/icons/PointerIcon.vue'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppPlaceholder from '@/components/ui/feedback/AppPlaceholder.vue'
import SegmentedControl from '@/components/ui/select/SegmentedControl.vue'

import DesignCheckRulesMenu from './DesignCheckRulesMenu.vue'
import { designCheckFocusRequested } from './focus'
import IssueGroup from './IssueGroup.vue'
import SeverityFilters from './SeverityFilters.vue'
import type { DesignCheckScope } from './types'
import { designCheck } from './ui'
import { useDesignCheckPanel } from './useDesignCheckPanel'

const { active, initialScope = 'page' } = defineProps<{
  active: boolean
  /** The scope listed first; a host that shows one layer's problems can open on the selection. */
  initialScope?: DesignCheckScope
}>()

const messages = useDesignCheckMessages()
const styles = designCheck()
const panel = useTemplateRef<HTMLElement>('panel')
const list = useTemplateRef<HTMLElement>('list')

const {
  check,
  scope,
  scopeKey,
  visibleSeverities,
  counts,
  groups,
  emptyState,
  documentNote,
  loading,
  isGroupOpen,
  setGroupOpen,
  clearFilters,
  showMoreRows,
  hoverRow
} = useDesignCheckPanel({ active: () => active, list, initialScope })

function focusPanel() {
  if (active) panel.value?.focus()
}

watch(() => active, focusPanel, { flush: 'post' })
useEventBus(designCheckFocusRequested).on(focusPanel)

async function applyFixes(requests: readonly LintFixRequest[]) {
  const focused = document.activeElement
  const restoreFocus = focused && panel.value?.contains(focused)
  check.applyFixes(requests)
  if (!restoreFocus) return
  await nextTick()
  if (active && !focused.isConnected && document.activeElement === document.body)
    panel.value?.focus()
}

const scopeOptions = computed(() => [
  { value: 'page' satisfies DesignCheckScope, label: messages.value.scopePage },
  { value: 'selection' satisfies DesignCheckScope, label: messages.value.scopeSelection },
  { value: 'document' satisfies DesignCheckScope, label: messages.value.scopeDocument }
])

const scopeModel = computed({
  get: () => scope.value,
  set: (value: string) => {
    if (value === 'page' || value === 'selection' || value === 'document') scope.value = value
  }
})
</script>

<template>
  <section
    ref="panel"
    data-test-id="design-check-panel"
    :aria-label="messages.tab"
    tabindex="-1"
    :class="styles.root()"
  >
    <div :class="styles.toolbar()">
      <SegmentedControl v-model="scopeModel" :label="messages.scope" :options="scopeOptions" />
      <div :class="styles.toolbarRow()">
        <SeverityFilters v-model="visibleSeverities" :counts="counts" />
        <DesignCheckRulesMenu />
      </div>
    </div>

    <p v-if="documentNote" :class="styles.status()" data-test-id="design-check-document-note">
      {{ documentNote }}
    </p>
    <p v-if="loading" :class="styles.status()" role="status">{{ messages.checking }}</p>

    <AppPlaceholder
      v-else-if="emptyState"
      :label="emptyState.label"
      :description="emptyState.kind === 'filtered' ? undefined : emptyState.description"
      :fill="false"
      :ui="{ root: 'pt-10' }"
      data-test-id="design-check-empty"
    >
      <template #icon>
        <icon-lucide-circle-check v-if="emptyState.kind === 'clean'" class="size-4 text-success" />
        <icon-lucide-list-filter v-else-if="emptyState.kind === 'filtered'" class="size-4" />
        <PointerIcon v-else class="size-4" />
      </template>
      <template v-if="emptyState.kind === 'filtered'" #action>
        <AppButton color="primary" size="xs" @click="clearFilters">
          {{ messages.clearFilters }}
        </AppButton>
      </template>
    </AppPlaceholder>

    <div v-else ref="list" :class="styles.list()" @mouseleave="hoverRow(null)">
      <IssueGroup
        v-for="group in groups"
        :key="group.ruleId"
        :group="group"
        :scope-key="scopeKey"
        :open="isGroupOpen(group)"
        @update:open="(open) => setGroupOpen(group.ruleId, open)"
        @open-row="(row) => void check.openIssue(row.issue)"
        @hover-row="hoverRow"
        @fix="(row) => row.action && applyFixes([row.action.request])"
        @fix-all="applyFixes(group.fixes)"
        @fix-selected="applyFixes"
        @turn-off="turnOffDesignCheckRule(group.ruleId)"
        @show-more="showMoreRows(group.ruleId)"
      />
    </div>
  </section>
</template>
