<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, useId, useTemplateRef, watch } from 'vue'

import { useCommonMessages } from '@open-pencil/vue/i18n'

import {
  chooseWorktreeFolder,
  worktreePreviewScript,
  worktreePreviewURL,
  type WorktreePreviewAttachment
} from '@/app/browser-preview/worktrees/attach'
import AppButton from '@/components/ui/button/AppButton.vue'
import { AppDialog } from '@/components/ui/dialog'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import AppCheckbox from '@/components/ui/toggle/AppCheckbox.vue'

import WorktreeBranches from './WorktreeBranches.vue'

const { busy = false, error } = defineProps<{ busy?: boolean; error?: string | null }>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ attach: [attachment: WorktreePreviewAttachment] }>()
const common = useCommonMessages()
const id = useId()
const formId = `${id}-form`
const folderId = `${id}-folder`
const folderStatusId = `${id}-folder-status`
const urlId = `${id}-url`
const urlHintId = `${id}-url-hint`
const urlErrorId = `${id}-url-error`
const urlInput = useTemplateRef('urlInput')
const launchId = `${id}-launch`
const scriptId = `${id}-script`
const scriptHintId = `${id}-script-hint`
const scriptInput = useTemplateRef('scriptInput')

const root = ref('')
const address = ref('')
const launch = ref(false)
const scriptName = ref('dev')
const choosing = ref(false)
const changingBranch = ref(false)
const pickerError = ref(false)
const attempted = ref(false)
const preview = computed(() => worktreePreviewURL(address.value))
const invalidFolder = computed(() => attempted.value && !root.value)
const invalidURL = computed(() => attempted.value && !preview.value)
const script = computed(() => (launch.value ? worktreePreviewScript(scriptName.value) : null))
const invalidScript = computed(() => attempted.value && launch.value && !script.value)
let pickerRevision = 0

watch(
  open,
  (visible) => {
    pickerRevision++
    if (!visible) return
    root.value = ''
    address.value = ''
    launch.value = false
    scriptName.value = 'dev'
    choosing.value = false
    pickerError.value = false
    attempted.value = false
  },
  { flush: 'sync' }
)

onScopeDispose(() => {
  pickerRevision++
})

function setOpen(visible: boolean): void {
  if (changingBranch.value) return
  open.value = visible
}

async function chooseFolder(): Promise<void> {
  if (!open.value || choosing.value || busy || changingBranch.value) return
  const revision = ++pickerRevision
  choosing.value = true
  pickerError.value = false
  try {
    const folder = await chooseWorktreeFolder()
    if (revision === pickerRevision && folder) root.value = folder
  } catch {
    if (revision === pickerRevision) pickerError.value = true
  } finally {
    if (revision === pickerRevision) choosing.value = false
  }
}

async function submit(): Promise<void> {
  if (!open.value || busy || choosing.value || changingBranch.value) return
  attempted.value = true
  const url = preview.value
  if (root.value && url && !invalidScript.value) {
    emit('attach', { root: root.value, url, ...(script.value ? { script: script.value } : {}) })
    return
  }
  const revision = pickerRevision
  await nextTick()
  if (!open.value || revision !== pickerRevision) return
  if (invalidFolder.value) document.getElementById(folderId)?.focus()
  else if (invalidURL.value) urlInput.value?.focus()
  else if (invalidScript.value) scriptInput.value?.focus()
}
</script>

<template>
  <AppDialog
    :open="open"
    heading="Worktree preview"
    description="Attach a running local preview or start one from a Git worktree."
    :close-label="common.close"
    :show-close="!changingBranch"
    size="sm"
    @update:open="setOpen"
  >
    <form :id="formId" class="space-y-4" novalidate @submit.prevent="submit">
      <fieldset class="space-y-2">
        <legend class="text-sm font-medium">Worktree folder</legend>
        <AppButton
          :id="folderId"
          size="md"
          variant="outline"
          :aria-describedby="folderStatusId"
          :disabled="busy || changingBranch"
          :loading="choosing"
          @click="chooseFolder"
        >
          <template #leading><icon-lucide-folder-open aria-hidden="true" /></template>
          {{ root ? 'Change folder…' : 'Choose folder…' }}
        </AppButton>
        <p
          :id="folderStatusId"
          class="text-xs wrap-anywhere whitespace-pre-wrap text-muted"
          role="status"
        >
          {{
            root ||
            (invalidFolder ? 'Choose the Git worktree’s root folder.' : 'No folder selected.')
          }}
        </p>
        <WorktreeBranches
          v-if="root"
          :key="root"
          v-model:changing="changingBranch"
          :root="root"
          :disabled="busy || choosing"
        />
        <AppAlert
          v-if="pickerError"
          tone="error"
          heading="Could not open the folder picker"
          description="Try choosing the folder again."
        />
      </fieldset>
      <div class="space-y-2">
        <label :for="urlId" class="block text-sm font-medium">Local preview URL</label>
        <AppInput
          :id="urlId"
          ref="urlInput"
          v-model="address"
          type="url"
          size="md"
          class="w-full"
          placeholder="http://127.0.0.1:3000"
          autocomplete="off"
          :spellcheck="false"
          :disabled="busy"
          :state="invalidURL ? 'invalid' : 'idle'"
          :aria-invalid="invalidURL"
          :aria-describedby="invalidURL ? urlErrorId : urlHintId"
        />
        <p v-if="invalidURL" :id="urlErrorId" class="text-xs text-error">
          Enter an HTTP or HTTPS address at 127.0.0.1 with a non-default port.
        </p>
        <p v-else :id="urlHintId" class="text-xs text-muted">
          {{
            launch
              ? 'Enter the loopback address and port for the new server.'
              : 'Use the address shown by the server running in this worktree.'
          }}
        </p>
      </div>
      <div class="space-y-2">
        <div class="flex items-center gap-2">
          <AppCheckbox
            :id="launchId"
            v-model="launch"
            :ariaLabelledby="`${launchId}-label`"
            :disabled="busy"
          />
          <label :id="`${launchId}-label`" :for="launchId" class="text-sm font-medium">
            Start an npm script
          </label>
        </div>
        <template v-if="launch">
          <label :for="scriptId" class="block text-sm font-medium">Script name</label>
          <AppInput
            :id="scriptId"
            ref="scriptInput"
            v-model="scriptName"
            size="md"
            class="w-full"
            autocomplete="off"
            :spellcheck="false"
            :disabled="busy"
            :state="invalidScript ? 'invalid' : 'idle'"
            :aria-invalid="invalidScript"
            :aria-describedby="scriptHintId"
          />
          <p v-if="invalidScript" :id="scriptHintId" class="text-xs text-error">
            Enter a script name from package.json, such as dev.
          </p>
          <p v-else :id="scriptHintId" class="text-xs text-muted">
            Run a trusted script from this worktree's package.json. Brutal sets HOST and PORT.
          </p>
        </template>
      </div>
      <AppAlert
        v-if="error"
        tone="error"
        :heading="
          launch ? 'Could not start the worktree preview' : 'Could not attach the worktree preview'
        "
        :description="error"
      />
    </form>
    <template #footer>
      <AppButton size="md" variant="outline" :disabled="changingBranch" @click="setOpen(false)">
        {{ common.cancel }}
      </AppButton>
      <AppButton
        type="submit"
        :form="formId"
        size="md"
        color="primary"
        variant="solid"
        :disabled="choosing || changingBranch"
        :loading="busy"
      >
        {{ launch ? 'Start preview' : 'Attach preview' }}
      </AppButton>
    </template>
  </AppDialog>
</template>
