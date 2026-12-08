<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, shallowRef, watch } from 'vue'

import {
  chooseWorktreeSource,
  finishWorktreeSource,
  reviewWorktreeSource,
  type WorktreeSourceChange
} from '@/app/browser-preview/worktrees/writeback'
import { getActiveEditorStoreOrNull, useEditorStore } from '@/app/editor/active-store'
import { toast } from '@/app/shell/ui'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppDialog from '@/components/ui/dialog/AppDialog.vue'
import { useHeldContent } from '@/components/ui/overlay/held'
import AppSelect from '@/components/ui/select/AppSelect.vue'

const { nodeId } = defineProps<{ nodeId: string }>()
const store = useEditorStore()
const choosing = ref(false)
const applying = ref(false)
const selection = computed(() => {
  void store.state.sceneVersion
  const graph = store.graph
  if (
    getActiveEditorStoreOrNull()?.graph !== graph ||
    store.state.readOnly ||
    store.state.selectedIds.size !== 1 ||
    !store.state.selectedIds.has(nodeId)
  )
    return null
  const node = graph.getNode(nodeId)
  const origin = store.canvasBrowsers.textSource(nodeId)
  const worktree = origin?.session.worktree
  if (node?.type !== 'TEXT' || !origin || !worktree) return null
  return { origin, worktree, text: node.text, page: store.state.currentPageId }
})

type Selection = NonNullable<typeof selection.value>
type Ticket = {
  selection: Selection
  token: string
}
const review = shallowRef<{ ticket: Ticket; change: WorktreeSourceChange } | null>(null)
const shown = useHeldContent(review)
const occurrence = ref(-1)
const options = computed(() =>
  (shown.value?.change.occurrences ?? []).map(({ line, column }, index) => ({
    label: `Line ${line}, column ${column}`,
    value: index
  }))
)
const selectedOccurrence = computed(() => shown.value?.change.occurrences[occurrence.value])
let active: Ticket | null = null
let trigger: HTMLButtonElement | null = null

function isCurrent(ticket: Ticket) {
  const current = selection.value
  return (
    active === ticket &&
    current?.origin === ticket.selection.origin &&
    current.page === ticket.selection.page &&
    current.text === ticket.selection.text
  )
}

function discard(ticket: Ticket) {
  void finishWorktreeSource(ticket.selection.worktree.session, ticket.token, false).catch(
    () => undefined
  )
}

function cancel() {
  if (applying.value) return
  const ticket = active
  active = null
  review.value = null
  if (ticket) discard(ticket)
}

watch(
  selection,
  () => {
    if (active && !isCurrent(active)) cancel()
  },
  { flush: 'sync' }
)
onScopeDispose(cancel)

function report(reason: unknown) {
  toast.error(reason instanceof Error ? reason.message : String(reason))
}

function restoreFocus(event?: Event) {
  if (!trigger?.isConnected || trigger.disabled) return
  event?.preventDefault()
  trigger.focus()
}

async function startReview(event: MouseEvent) {
  const current = selection.value
  if (
    !current ||
    choosing.value ||
    applying.value ||
    active ||
    current.text === current.origin.before
  )
    return
  trigger = event.currentTarget instanceof HTMLButtonElement ? event.currentTarget : null
  const ticket = { selection: current, token: crypto.randomUUID() }
  active = ticket
  choosing.value = true
  const { worktree, origin, text } = current
  try {
    const path = await chooseWorktreeSource(worktree.root)
    if (!path || !isCurrent(ticket)) return
    const change = await reviewWorktreeSource({
      session: worktree.session,
      token: ticket.token,
      sourceURL: origin.sourceURL,
      path,
      before: origin.before,
      after: text
    })
    if (isCurrent(ticket)) {
      occurrence.value = change.occurrences.length === 1 ? 0 : -1
      review.value = { ticket, change }
    }
  } catch (reason) {
    if (isCurrent(ticket)) report(reason)
  } finally {
    choosing.value = false
    if (review.value?.ticket !== ticket) {
      if (active === ticket) active = null
      discard(ticket)
      if (selection.value?.origin === current.origin) {
        await nextTick()
        restoreFocus()
      }
    }
  }
}

async function apply() {
  const ticket = review.value?.ticket
  const location = occurrence.value
  if (!ticket || !selectedOccurrence.value || !isCurrent(ticket) || applying.value) return
  applying.value = true
  const { origin, text, worktree } = ticket.selection
  const pool = store.canvasBrowsers
  try {
    await finishWorktreeSource(worktree.session, ticket.token, true, location)
    pool.acceptTextChange(nodeId, origin, text)
    toast.info('Source change applied.')
  } catch (reason) {
    report(reason)
  } finally {
    applying.value = false
    cancel()
  }
}
</script>

<template>
  <div v-if="selection" class="border-b border-border px-3 py-2">
    <AppButton
      variant="soft"
      class="w-full justify-start"
      :disabled="selection.text === selection.origin.before || applying"
      :loading="choosing"
      @click="startReview"
    >
      <template #leading><icon-lucide-file-diff aria-hidden="true" /></template>
      Review source change…
    </AppButton>
  </div>
  <AppDialog
    :open="!!review"
    heading="Review source change"
    description="Apply this one text replacement to the selected file in your attached Git worktree."
    close-label="Close source review"
    :show-close="!applying"
    size="lg"
    @close-auto-focus="restoreFocus"
    @update:open="
      (open) => {
        if (!open) cancel()
      }
    "
  >
    <template v-if="shown">
      <p class="text-sm wrap-anywhere">
        <span class="font-medium">{{ shown.change.path }}</span>
        <span class="text-muted"> · {{ shown.change.branch }}</span>
        <span v-if="options.length === 1" class="text-muted"> · {{ options[0]?.label }}</span>
      </p>
      <p class="mt-1 mb-3 text-xs wrap-anywhere text-muted">
        {{ shown.ticket.selection.worktree.root }}
      </p>
      <div v-if="options.length > 1" class="mb-3 space-y-1">
        <p class="text-sm">{{ options.length }} exact matches in this file</p>
        <AppSelect
          v-model="occurrence"
          label="Source location to change"
          placeholder="Choose a source location"
          size="sm"
          :options="options"
          :disabled="applying"
        />
      </div>
      <dl v-if="selectedOccurrence" class="max-h-80 overflow-auto rounded-md border border-border">
        <div class="space-y-1 bg-error-bg px-3 py-2">
          <dt class="text-xs font-medium text-error">Before</dt>
          <dd class="font-mono text-sm wrap-anywhere whitespace-pre-wrap">
            {{ selectedOccurrence.before }}
          </dd>
        </div>
        <div class="space-y-1 border-t border-border bg-success/10 px-3 py-2">
          <dt class="text-xs font-medium text-success">After</dt>
          <dd class="font-mono text-sm wrap-anywhere whitespace-pre-wrap">
            {{ selectedOccurrence.after }}
          </dd>
        </div>
      </dl>
    </template>
    <template #footer>
      <AppButton variant="outline" :disabled="applying" @click="cancel">Cancel</AppButton>
      <AppButton
        color="primary"
        variant="solid"
        :disabled="!selectedOccurrence"
        :loading="applying"
        @click="apply"
      >
        Apply change
      </AppButton>
    </template>
  </AppDialog>
</template>
