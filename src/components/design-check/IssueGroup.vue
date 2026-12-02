<script setup lang="ts">
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger
} from 'reka-ui'
import { computed, ref, watch } from 'vue'

import type { LintFixRequest } from '@open-pencil/core/lint'
import { useDesignCheckMessages } from '@open-pencil/vue/i18n'

import AppButton from '@/components/ui/button/AppButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppCollapsible from '@/components/ui/collapsible/AppCollapsible.vue'
import SeverityIcon from '@/components/ui/feedback/SeverityIcon.vue'
import { menuItem, useMenuUI } from '@/components/ui/menu/menu'
import MenuScrollArea from '@/components/ui/menu/MenuScrollArea.vue'
import Tip from '@/components/ui/overlay/Tip.vue'

import IssueRow from './IssueRow.vue'
import type { IssueGroupView, IssueRowView } from './types'
import { designCheck } from './ui'

const { group, scopeKey } = defineProps<{ group: IssueGroupView; scopeKey?: string }>()
const open = defineModel<boolean>('open', { default: true })
const emit = defineEmits<{
  openRow: [row: IssueRowView]
  hoverRow: [row: IssueRowView | null]
  fix: [row: IssueRowView]
  fixAll: []
  fixSelected: [fixes: LintFixRequest[]]
  turnOff: []
  showMore: []
}>()

const messages = useDesignCheckMessages()
const styles = designCheck()
const menuCls = useMenuUI({ content: 'min-w-40' })
const itemCls = menuItem({ justify: 'start' })
const menuOpen = ref(false)

const hiddenCount = computed(() => group.count - group.rows.length)
const selecting = ref(false)
const selected = ref(new Set<string>())
const canSelect = computed(() => group.batchFindings.some((finding) => finding.fix))
const chosen = computed(() =>
  group.batchFindings.filter((finding) => selected.value.has(finding.id))
)
const fixes = computed(() => chosen.value.flatMap(({ fix }) => (fix ? [fix] : [])))
const skipped = computed(() => chosen.value.length - fixes.value.length)

function leaveSelection() {
  selecting.value = false
  selected.value.clear()
}

watch(() => scopeKey, leaveSelection)
watch(
  () => group.batchFindings,
  (findings) => {
    if (selected.value.size === 0) return
    const inScope = new Set(findings.map(({ id }) => id))
    for (const id of selected.value) {
      if (!inScope.has(id)) selected.value.delete(id)
    }
  }
)

function toggleSelection() {
  if (selecting.value) leaveSelection()
  else selecting.value = true
}

function selectAll() {
  selected.value = new Set(group.batchFindings.map(({ id }) => id))
}

function checkFinding(id: string, checked: boolean) {
  if (checked) selected.value.add(id)
  else selected.value.delete(id)
}

function applySelected() {
  if (fixes.value.length === 0) return
  emit('fixSelected', fixes.value)
  leaveSelection()
}
</script>

<template>
  <AppCollapsible
    v-model:open="open"
    :trigger-tab-index="0"
    :data-rule-id="group.ruleId"
    :data-menu-open="menuOpen ? '' : undefined"
    :ui="{
      root: styles.group(),
      header: styles.groupHeader(),
      trigger: styles.groupTrigger(),
      icon: styles.chevron(),
      label: styles.groupLabel(),
      actions: styles.groupActions()
    }"
  >
    <template #label>
      <SeverityIcon :severity="group.severity" />
      <Tip :label="group.help ?? undefined" side="left">
        <span :class="styles.groupTitle()">{{ group.title }}</span>
      </Tip>
      <span :class="styles.groupCount()">{{ group.count }}</span>
    </template>
    <template #actions>
      <AppButton
        v-if="group.fixes.length > 1 && !selecting"
        color="primary"
        size="xs"
        tabindex="0"
        @click="emit('fixAll')"
      >
        {{
          group.bindsOnly
            ? messages.bindAll({ count: group.fixes.length })
            : messages.fixAll({ count: group.fixes.length })
        }}
      </AppButton>
      <DropdownMenuRoot v-model:open="menuOpen" :modal="false">
        <DropdownMenuTrigger as-child>
          <IconButton size="xs" :label="messages.ruleActions" tabindex="0">
            <icon-lucide-ellipsis class="size-3.5" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuPortal>
          <DropdownMenuContent side="bottom" align="end" :side-offset="4" :class="menuCls.content">
            <MenuScrollArea>
              <DropdownMenuItem :class="itemCls" @select="emit('turnOff')">
                <icon-lucide-eye-off class="size-3.5 text-muted" aria-hidden="true" />
                {{ messages.turnOffRule }}
              </DropdownMenuItem>
            </MenuScrollArea>
          </DropdownMenuContent>
        </DropdownMenuPortal>
      </DropdownMenuRoot>
    </template>

    <div v-if="canSelect || selecting" :class="styles.batchToolbar()">
      <AppButton size="xs" tabindex="0" :aria-pressed="selecting" @click="toggleSelection">
        {{ selecting ? messages.doneSelecting : messages.selectFindings }}
      </AppButton>
      <template v-if="selecting">
        <AppButton
          size="xs"
          tabindex="0"
          :disabled="chosen.length === group.batchFindings.length"
          @click="selectAll"
        >
          {{ messages.selectAllFindings({ count: group.batchFindings.length }) }}
        </AppButton>
        <AppButton v-if="chosen.length" size="xs" tabindex="0" @click="selected.clear()">
          {{ messages.clearFindingSelection }}
        </AppButton>
        <AppButton
          size="xs"
          tabindex="0"
          color="primary"
          variant="outline"
          :disabled="fixes.length === 0"
          @click="applySelected"
        >
          {{ messages.fixSelectedFindings({ count: fixes.length }) }}
        </AppButton>
        <div :class="styles.batchStatus()" role="status">
          <span>{{ messages.selectedFindingsCount({ count: chosen.length }) }}</span>
          <span v-if="skipped">{{ messages.skippedFindingsCount({ count: skipped }) }}</span>
          <span v-if="hiddenCount">{{
            messages.selectAllIncludesHidden({ count: hiddenCount })
          }}</span>
        </div>
      </template>
    </div>

    <ul :class="styles.rows()">
      <IssueRow
        v-for="row in group.rows"
        :key="row.issue.id"
        :row="row"
        :selecting="selecting"
        :checked="selected.has(row.issue.id)"
        @check="(checked) => checkFinding(row.issue.id, checked)"
        @open="emit('openRow', row)"
        @hover="(hovered) => emit('hoverRow', hovered ? row : null)"
        @fix="emit('fix', row)"
      />
    </ul>
    <AppButton
      v-if="hiddenCount > 0"
      color="primary"
      size="xs"
      tabindex="0"
      :class="styles.more()"
      @click="emit('showMore')"
    >
      {{ messages.showMore({ count: hiddenCount }) }}
    </AppButton>
  </AppCollapsible>
</template>
