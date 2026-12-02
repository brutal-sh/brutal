<script setup lang="ts">
import { computed, ref, shallowRef, useId } from 'vue'

import {
  changeWorktreeBranch,
  readWorktreeBranches,
  type WorktreeBranches
} from '@/app/browser-preview/worktrees/refs'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

const { root, disabled } = defineProps<{ root: string; disabled: boolean }>()
const changing = defineModel<boolean>('changing', { required: true })
const id = useId()
const panelId = `${id}-branches`
const nameId = `${id}-branch-name`
const expanded = ref(false)
const loading = ref(false)
const snapshot = shallowRef<WorktreeBranches | null>(null)
const target = ref('')
const name = ref('')
const error = ref('')
const busy = computed(() => disabled || loading.value || changing.value)
const options = computed(() =>
  (snapshot.value?.branches ?? []).map(({ name, checkedOutElsewhere }) => ({
    value: name,
    label: checkedOutElsewhere ? `${name} (checked out elsewhere)` : name,
    disabled: checkedOutElsewhere
  }))
)
const canSwitch = computed(
  () =>
    target.value !== snapshot.value?.current &&
    options.value.some(({ value, disabled }) => value === target.value && !disabled)
)

function message(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason)
}

async function refresh() {
  error.value = ''
  loading.value = true
  try {
    snapshot.value = await readWorktreeBranches(root)
    target.value = snapshot.value.current ?? ''
  } catch (reason) {
    snapshot.value = null
    error.value = message(reason)
  } finally {
    loading.value = false
  }
}

async function toggle() {
  expanded.value = !expanded.value
  if (expanded.value) await refresh()
}

async function change(create: boolean) {
  const branch = create ? name.value.trim() : target.value
  const current = snapshot.value
  if (!current || busy.value || !branch || (!create && !canSwitch.value)) return
  changing.value = true
  error.value = ''
  try {
    await changeWorktreeBranch(root, current, branch, create)
    name.value = ''
    await refresh()
  } catch (reason) {
    error.value = message(reason)
  } finally {
    changing.value = false
  }
}
</script>

<template>
  <div class="space-y-2">
    <AppButton
      variant="ghost"
      :aria-expanded="expanded"
      :aria-controls="panelId"
      :disabled="busy"
      @click="toggle"
    >
      <template #leading><icon-lucide-git-branch aria-hidden="true" /></template>
      Local branches
    </AppButton>

    <div v-show="expanded" :id="panelId" class="space-y-3 rounded-md border border-border p-3">
      <div class="flex items-center justify-between gap-2">
        <p v-if="snapshot" role="status" class="min-w-0 text-xs wrap-anywhere text-muted">
          {{ snapshot.current ? 'Current branch' : 'Detached HEAD' }}
          <strong class="font-medium text-surface">{{
            snapshot.current ?? snapshot.head.slice(0, 7)
          }}</strong>
        </p>
        <AppButton size="xs" variant="outline" :loading="loading" :disabled="busy" @click="refresh">
          Refresh
        </AppButton>
      </div>
      <template v-if="snapshot">
        <div class="flex items-center gap-2">
          <AppSelect
            v-model="target"
            label="Local branch to switch to"
            placeholder="Choose a branch"
            size="sm"
            :options="options"
            :disabled="busy"
            :ui="{ trigger: 'min-w-0 flex-1' }"
          />
          <AppButton variant="outline" :disabled="busy || !canSwitch" @click="change(false)">
            Switch branch
          </AppButton>
        </div>
        <div class="space-y-1">
          <label :for="nameId" class="block text-xs font-medium">New branch name</label>
          <div class="flex items-center gap-2">
            <AppInput
              :id="nameId"
              v-model="name"
              class="min-w-0 flex-1"
              size="sm"
              :disabled="busy"
              autocomplete="off"
              :spellcheck="false"
              @keydown.enter.prevent="change(true)"
            />
            <AppButton variant="outline" :disabled="busy || !name.trim()" @click="change(true)">
              Create and switch
            </AppButton>
          </div>
        </div>
      </template>
      <AppAlert v-if="error" tone="error" heading="Local Git branches" :description="error" />
    </div>
  </div>
</template>
