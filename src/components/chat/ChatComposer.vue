<script setup lang="ts">
import type { CompletionSource } from '@codemirror/autocomplete'
import type { ChatStatus } from 'ai'
import { TooltipProvider } from 'reka-ui'
import { computed, useTemplateRef, type Ref } from 'vue'

import { useI18n } from '@open-pencil/vue/i18n'

import { useChatEditor } from '@/components/chat/composer/useChatEditor'
import IconButton from '@/components/ui/button/IconButton.vue'
import InputGroup from '@/components/ui/input/InputGroup.vue'

const {
  status,
  disabled = false,
  compact = false,
  draftText,
  hasSelection = false,
  completions = [],
  takeBack
} = defineProps<{
  status: ChatStatus
  disabled?: boolean
  compact?: boolean
  draftText?: Ref<string>
  hasSelection?: boolean
  /** What `@` and `/` offer; read once, when the field mounts. */
  completions?: CompletionSource[]
  /** Messages waiting to be sent, taken back into the field by Up on its first line. */
  takeBack?: () => string | null
}>()
const emit = defineEmits<{
  /** `afterWork` asks, while the agent works, to wait until it has finished (Alt+Enter). */
  submit: [text: string, afterWork: boolean]
  stop: []
  /** Escape while the agent works: stop it and send what is waiting. */
  interrupt: []
  settings: []
  paste: [event: ClipboardEvent]
}>()
const { ai } = useI18n()
const drawerColumn =
  'group-data-[in-drawer]/agent:flex group-data-[in-drawer]/agent:min-h-0 group-data-[in-drawer]/agent:flex-col'
/** The agent is replying; messages written now wait for it, so the field stays open. */
const working = computed(() => status === 'streaming' || status === 'submitted')
const host = useTemplateRef<HTMLDivElement>('host')
const editor = useChatEditor(host, {
  text: draftText,
  label: () => ai.value.describeChange,
  placeholder: () => {
    if (working.value) return ai.value.queueMessage
    return compact ? ai.value.canvasPrompt : ai.value.describeChange
  },
  editable: () => !disabled,
  attributes: { 'data-slot': 'chat-composer-input', 'data-test-id': 'chat-input' },
  completions,
  onSubmit: submit,
  onCancel: () => {
    if (!working.value) return false
    emit('interrupt')
    return true
  },
  onTakeBack: () => takeBack?.() ?? null
})
const { text } = editor
const message = computed(() => text.value.trim())
const canSubmit = computed(
  () => !disabled && (Boolean(message.value) || (hasSelection && !working.value))
)
/** Stop while the agent works; once something is typed, Send queues it instead. */
const showStop = computed(() => disabled || (working.value && !canSubmit.value))

function submit(afterWork = false) {
  if (!canSubmit.value) return
  const submitted = message.value
  editor.setText('')
  emit('submit', submitted, afterWork)
}

function handleSubmit(event: Event) {
  event.preventDefault()
  submit()
}

defineExpose({ insert: editor.insert, focus: editor.focus })
</script>
<template>
  <TooltipProvider>
    <!-- The message box rests on the panel as a card, its shadow parting it from the messages. -->
    <div
      class="shrink-0 px-2.5 pt-1 pb-2.5 group-data-[docked=true]/agent:p-0 group-data-[in-drawer]/agent:shrink"
      :class="drawerColumn"
    >
      <form
        class="relative"
        :class="drawerColumn"
        @submit="handleSubmit"
        @paste.stop="emit('paste', $event)"
      >
        <InputGroup
          :disabled="disabled"
          :compact="compact"
          :ui="
            compact
              ? undefined
              : {
                  root: `${drawerColumn} shadow-[0_1px_2px_rgb(0_0_0/0.08),0_4px_14px_rgb(0_0_0/0.12)] group-data-[docked=true]/agent:flex group-data-[docked=true]/agent:min-h-[110px] group-data-[docked=true]/agent:flex-col group-data-[docked=true]/agent:rounded-[20px] group-data-[docked=true]/agent:bg-panel group-data-[docked=true]/agent:shadow-none group-data-[in-drawer]/agent:has-[>[data-slot=input-group-attachment]]:[--chat-editor-min-height:0px]`,
                  attachment:
                    'group-data-[in-drawer]/agent:min-h-0 group-data-[in-drawer]/agent:max-h-28 group-data-[in-drawer]/agent:overflow-y-auto',
                  control: `${drawerColumn} group-data-[docked=true]/agent:flex-1`,
                  toolbar:
                    'group-data-[docked=true]/agent:px-2.5 group-data-[docked=true]/agent:pb-2 group-data-[in-drawer]/agent:shrink-0'
                }
          "
        >
          <template v-if="$slots.attachment" #attachment><slot name="attachment" /></template>
          <template v-if="$slots.context" #context><slot name="context" /></template>

          <div
            ref="host"
            class="min-w-0 group-data-[in-drawer]/agent:overflow-hidden group-data-[in-drawer]/agent:[&_.cm-editor]:min-h-0"
            :class="[
              drawerColumn,
              compact
                ? 'font-normal [--chat-editor-font-size:13px] [--chat-editor-min-height:42px] [--chat-editor-padding:10px_6px] [&_.cm-placeholder]:inline-block [&_.cm-placeholder]:max-w-full [&_.cm-placeholder]:truncate [&_.cm-placeholder]:align-top'
                : 'group-data-[docked=true]/agent:min-h-[72px]'
            ]"
            @copy.stop
            @cut.stop
          />

          <template #leading><slot name="leading" /></template>

          <template #model><slot name="model" /></template>

          <template #actions>
            <IconButton
              v-if="!compact"
              :label="ai.providerSettings"
              size="sm"
              data-test-id="provider-settings-trigger"
              @click="emit('settings')"
            >
              <icon-lucide-settings class="size-3.5" />
            </IconButton>
            <IconButton
              v-if="showStop"
              :label="ai.stopGenerating"
              size="sm"
              data-test-id="chat-stop-button"
              class="border border-border"
              @click="emit('stop')"
            >
              <icon-lucide-square class="size-3" />
            </IconButton>
            <IconButton
              v-else
              :label="ai.sendMessage"
              size="sm"
              type="submit"
              data-test-id="chat-send-button"
              class="bg-accent text-on-accent hover:bg-accent/90 hover:text-on-accent"
              :class="
                compact
                  ? 'size-5 rounded-full disabled:bg-hover disabled:text-muted disabled:opacity-100 [[data-theme=light]_&]:disabled:bg-[#e4e4e7] [[data-theme=light]_&]:disabled:text-white'
                  : undefined
              "
              :disabled="!canSubmit"
            >
              <icon-lucide-arrow-up v-if="compact" class="size-3.5" />
              <icon-lucide-send v-else class="size-3.5" />
            </IconButton>
          </template>
        </InputGroup>
        <!-- Over the input while files are dragged onto the chat. -->
        <slot name="overlay" />
      </form>
    </div>
  </TooltipProvider>
</template>
