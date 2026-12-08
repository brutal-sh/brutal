<script setup lang="ts">
import type { Chat } from '@ai-sdk/vue'
import { useClipboard } from '@vueuse/core'
import type { UIMessage } from 'ai'
import { animate } from 'motion-v'
import { TabsContent } from 'reka-ui'
import {
  computed,
  nextTick,
  onScopeDispose,
  provide,
  ref,
  shallowRef,
  useTemplateRef,
  watch
} from 'vue'

import { IS_TAURI } from '@open-pencil/core/constants'
import { useI18n } from '@open-pencil/vue/i18n'

import { revokeImagePreviewURL } from '@/app/ai/attachment/image/prepare'
import { chatDocumentId } from '@/app/ai/chat/history/document'
import {
  dismissParallelDesign,
  parallelDesignFor,
  startParallelDesign
} from '@/app/ai/chat/parallel/run'
import {
  clearQueuedMessages,
  enqueueMessage,
  queuedMessages,
  removeQueuedMessage,
  takeNextMessage
} from '@/app/ai/chat/queue'
import { referenceLink, type HistoryReferenceKind } from '@/app/ai/chat/references/link'
import { useChatRunLocation } from '@/app/ai/chat/run-location'
import type { ChatSubmission } from '@/app/ai/chat/submission/types'
import { useChatSubmission } from '@/app/ai/chat/submission/use'
import { saveChatTrace } from '@/app/ai/chat/trace/export'
import { useAIChat } from '@/app/ai/chat/use'
import {
  aiModelSettings,
  modelConnection,
  modelProfile,
  setModelRoleAssignment,
  type AIModelProfileId
} from '@/app/ai/models'
import { openAISetup } from '@/app/ai/models/settings/onboarding/dialog'
import { runForChat } from '@/app/ai/reply/run'
import { didHitStepLimit } from '@/app/ai/tools'
import { cloudBillingURL } from '@/app/cloud/integration'
import { getActiveEditorStore, useEditorStore } from '@/app/editor/active-store'
import { homeCreation, takeHomeCreation } from '@/app/home/creation'
import { useDateFormat } from '@/app/i18n/date'
import { openSettingsDialog } from '@/app/settings/dialog'
import { useMotionTransition } from '@/app/shell/motion/transitions'
import { useActionToast } from '@/app/shell/toast/action'
import { openExternalLink, toast } from '@/app/shell/ui'
import { activeTab } from '@/app/tabs'
import { writeTauriClipboardText } from '@/app/tauri/clipboard'
import ChatDraftAttachments from '@/components/chat/attachment/ChatDraftAttachments.vue'
import ChatFollowAgentsToggle from '@/components/chat/ChatFollowAgentsToggle.vue'
import ChatHistory from '@/components/chat/ChatHistory.vue'
import ChatHistoryList from '@/components/chat/ChatHistoryList.vue'
import ChatHistoryOrigin from '@/components/chat/ChatHistoryOrigin.vue'
import ChatInput from '@/components/chat/ChatInput.vue'
import ChatParallelDesign from '@/components/chat/ChatParallelDesign.vue'
import ChatPermissionDialog from '@/components/chat/ChatPermissionDialog.vue'
import ChatProfileSelect from '@/components/chat/ChatProfileSelect.vue'
import ChatProviderSetup from '@/components/chat/ChatProviderSetup.vue'
import ChatRunLocation from '@/components/chat/ChatRunLocation.vue'
import ChatTranscript from '@/components/chat/ChatTranscript.vue'
import { useImageDrop } from '@/components/chat/input/useImageDrop'
import { OPEN_CHAT_REFERENCE } from '@/components/chat/tool/context'
import AppButton from '@/components/ui/button/AppButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import { AppConfirmationDialog } from '@/components/ui/dialog'
import { motionTransitions } from '@/theme/motion/transitions'

const {
  docked = false,
  inDrawer = false,
  activePanel = 'chat',
  composerTarget = null
} = defineProps<{
  docked?: boolean
  inDrawer?: boolean
  activePanel?: string
  composerTarget?: HTMLElement | null
}>()

const {
  isConfigured,
  ensureChat,
  history,
  historyReferences,
  canContinueWithProvider,
  chatFailure,
  clearChatFailure,
  providerID
} = useAIChat()
const emit = defineEmits<{ showChat: [] }>()
const { ai, common, menu } = useI18n()
const dates = useDateFormat()
const { copy, isSupported: clipboardSupported } = useClipboard()
const { showActionToast } = useActionToast()
const runLocation = useChatRunLocation()
const editor = useEditorStore()
const {
  images: draftImages,
  textFiles: draftTextFiles,
  removeImage,
  removeTextFile
} = editor.chatDraft

const chat = shallowRef<Chat<UIMessage> | null>(null)
const submission = useChatSubmission({
  chat,
  ensureChat,
  flush: history.flush,
  clearFailure: clearChatFailure,
  getEditor: getActiveEditorStore,
  messages: computed(() => ({
    openSettings: ai.value.openProviderSettingsAction,
    requestFailed: ai.value.chatRequestFailed,
    visionUnavailable: ai.value.visionModelUnavailable,
    cloudUnavailable: ai.value.chatCloudUnavailable,
    runSetup: ai.value.aiSetupRun,
    agentSetup: {
      'companion-missing': ai.value.chatPiCompanionMissing,
      'companion-outdated': ai.value.chatPiCompanionOutdated,
      'mcp-outdated': ai.value.chatMCPOutdated,
      'pi-sign-in': ai.value.chatPiSignIn,
      'pi-model': ai.value.chatPiModel
    }
  })),
  reportError: toast.error,
  openModelSettings: () => openSettingsDialog('ai'),
  openSetup: () => openAISetup()
})

const chatInput = useTemplateRef<{
  dropFiles: (files: File[]) => void
}>('chatInput')
const panel = useTemplateRef<HTMLElement>('panel')
const composer = useTemplateRef<HTMLElement>('composer')
const floatingHistory = useTemplateRef<HTMLElement>('floatingHistory')
const dropTarget = computed(() => (composerTarget ? composer.value : panel.value))
const chatContent = useTemplateRef<InstanceType<typeof TabsContent>>('chatContent')
// Images dropped anywhere on the chat go to the composer, when there is one to take them.
const { dragging: draggingImages } = useImageDrop(dropTarget, {
  enabled: () => chatInput.value !== null,
  onImages: (files) => chatInput.value?.dropFiles(files)
})
const composerTransition = useMotionTransition(motionTransitions.layout)
let composerAnimation: ReturnType<typeof animate> | undefined

watch(
  [() => composerTarget, composerTransition],
  async ([target, transition], [previous], onCleanup) => {
    const footer = composer.value
    const from = footer?.getBoundingClientRect()
    composerAnimation?.cancel()
    if (target === previous || !footer || !from || transition.duration === 0) return

    // Measure on either side of Teleport's DOM move so the same composer can slide between hosts.
    let superseded = false
    onCleanup(() => {
      superseded = true
    })
    await nextTick()
    if (superseded) return
    const to = footer.getBoundingClientRect()
    if (!to.width) return
    composerAnimation = animate(
      footer,
      { transform: [`translate(${from.x - to.x}px, ${from.bottom - to.bottom}px)`, 'none'] },
      transition
    )
  }
)
onScopeDispose(() => composerAnimation?.cancel())

let viewGeneration = 0
let viewClosed = false
onScopeDispose(() => {
  viewClosed = true
  submission.cancel()
})

/** Puts an unsent message back only in the conversation it was written in. */
async function submitMessage(message: ChatSubmission) {
  const generation = viewGeneration
  if (await submission.submit(message)) return
  if (generation === viewGeneration || viewClosed || getActiveEditorStore() !== editor) {
    editor.chatDraft.restoreUnsent(message)
  } else for (const image of message.images) revokeImagePreviewURL(image.previewURL)
}
// Restoring local history must not open a provider connection or read credentials.
void history
  .initialize()
  .then(() => {
    if (!viewClosed && viewGeneration === 0) chat.value = history.activeChat.value
    return undefined
  })
  .catch(() => {
    toast.error(ai.value.chatHistoryFailed)
  })

const messages = computed(() => chat.value?.messages ?? history.messages.value)
const transcript = computed(() => {
  const pending = submission.preview.value
  return pending ? [...messages.value, pending] : messages.value
})
const savedChats = computed(() => {
  const documentId = chatDocumentId(getActiveEditorStore())
  return history.conversations.value.map((conversation) => ({
    ...conversation,
    available: conversation.documentId === documentId
  }))
})
const copyableChatIds = computed(() => new Set(history.conversations.value.map(({ id }) => id)))
const historyOptions = computed(() => {
  const current = history.current.value
  if (!current || savedChats.value.some((row) => row.id === current.id)) return savedChats.value
  return [
    { ...current, available: current.documentId === chatDocumentId(getActiveEditorStore()) },
    ...savedChats.value
  ]
})
const agentHistoryReadOnly = computed(
  () => history.agentReadOnly.value && (!chat.value || history.chatEnded.value)
)
const canRetrySavedRequest = computed(
  () =>
    chat.value === null &&
    isConfigured.value &&
    !history.busy.value &&
    !history.readOnly.value &&
    !agentHistoryReadOnly.value &&
    !submission.busy.value
)
/** Set while the conversation changes, so stopping its reply does not send what waits. */
let queueHeld = false
async function historyAction(action: () => Promise<unknown>, revealChat = false) {
  const generation = ++viewGeneration
  const left = history.current.value?.id
  let switched = false
  submission.cancel()
  queueHeld = true
  try {
    await action()
    switched = true
  } catch {
    toast.error(ai.value.chatHistoryFailed)
  } finally {
    queueHeld = false
    if (generation === viewGeneration) {
      // Waiting messages belong to the conversation that was left, which a switch failing part
      // way, after it opened another, has left too; a switch that failed before keeps them.
      if (switched || history.current.value?.id !== left) {
        clearQueuedMessages()
        chat.value = history.activeChat.value
        if (switched && revealChat && activePanel === 'chat-history') void revealConversation()
      } else if (status.value === 'ready') {
        // The stopped reply may have ended while the switch held the queue, which then waits
        // for no reply to end.
        sendNextQueued()
      }
    }
  }
}

async function revealConversation() {
  emit('showChat')
  await nextTick()
  const content: unknown = chatContent.value?.$el
  if (activePanel === 'chat' && content instanceof HTMLElement) content.focus()
}

function openConversation(id: string, revealChat = false) {
  if (id === history.current.value?.id) {
    if (revealChat) void revealConversation()
    return
  }
  void historyAction(() => history.open(id), revealChat)
}

provide(OPEN_CHAT_REFERENCE, (id) => openConversation(id, true))

async function copyHistoryReference(id: string, kind: HistoryReferenceKind) {
  const reference = historyReferences.forCopy(id, kind, ai.value.newChat)
  if (!reference || (!IS_TAURI && !clipboardSupported.value)) {
    toast.error(ai.value.copyChatReferenceFailed)
    return
  }
  try {
    const text = referenceLink(reference)
    if (IS_TAURI) await writeTauriClipboardText(text)
    else await copy(text)
    showActionToast(common.value.copied)
  } catch {
    toast.error(ai.value.copyChatReferenceFailed)
  }
}

async function renameConversation(id: string, title: string) {
  try {
    await history.rename(id, title)
  } catch {
    toast.error(ai.value.chatHistoryFailed)
  }
}

async function saveTrace(id: string) {
  const conversation = history.current.value
  if (conversation?.id !== id) return
  try {
    await saveChatTrace(conversation, messages.value)
  } catch {
    toast.error(ai.value.chatTraceFailed)
  }
}

/**
 * A Cloud that bills sells more credits; a self-hosted one has only the allowance its
 * administrator set, which renews or is raised.
 */
function cloudCreditsMessage(resetsAt: string | undefined): string {
  if (cloudBillingURL.value) return ai.value.chatCloudCreditsExhausted
  if (!resetsAt) return ai.value.chatCloudAllowanceUsed
  return ai.value.chatCloudAllowanceUsedUntil({ date: dates.format(resetsAt, 'dayTime') })
}
const failureMessage = computed(() => {
  switch (chatFailure.value?.reason) {
    case 'authentication':
      return ai.value.chatAuthenticationFailed
    case 'forbidden':
      return ai.value.chatForbidden
    case 'insufficient-credit':
      return ai.value.chatInsufficientCredit
    case 'cloud-credits-exhausted':
      return cloudCreditsMessage(chatFailure.value.resetsAt)
    case 'agent-model-unavailable':
      return chatFailure.value.detail ?? ai.value.chatModelNotFound
    case 'model-not-found':
      return ai.value.chatModelNotFound
    case 'network':
      return ai.value.chatNetworkFailed
    case 'output-limit':
      return ai.value.chatOutputLimit
    case 'rate-limit':
      return ai.value.chatRateLimited
    case 'request-failed':
      return ai.value.chatRequestFailed
    case 'sign-in-expired':
      return ai.value.chatSignInExpired
    case 'plan-forbidden':
      return ai.value.chatPlanForbidden
    default:
      return null
  }
})
const failureHasSettingsAction = computed(() =>
  ['authentication', 'forbidden', 'model-not-found', 'sign-in-expired', 'plan-forbidden'].includes(
    chatFailure.value?.reason ?? ''
  )
)
const status = computed(() => chat.value?.status ?? 'ready')
const twoVersions = ref(false)
const parallel = computed(() => parallelDesignFor(getActiveEditorStore()))
const canRunParallel = computed(
  () => providerID.value === 'acp:codex' && (status.value === 'ready' || status.value === 'error')
)
const showParallelToggle = computed(
  () =>
    isConfigured.value &&
    canRunParallel.value &&
    !parallel.value &&
    !agentHistoryReadOnly.value &&
    !history.readOnly.value
)
watch([activeTab, canRunParallel], () => {
  twoVersions.value = false
})
const modelSelectionDisabled = computed(
  () =>
    submission.busy.value ||
    history.busy.value ||
    status.value === 'submitted' ||
    status.value === 'streaming'
)
const pendingModel = shallowRef<{ id: AIModelProfileId; conversationId: string } | null>(null)
const confirmModelSwitch = computed({
  get: () => pendingModel.value !== null,
  set: (open: boolean) => {
    if (!open) pendingModel.value = null
  }
})

function selectModel(id: AIModelProfileId) {
  if (modelSelectionDisabled.value || id === aiModelSettings.value.assignments.design) return
  const profile = modelProfile(id)
  const connection = profile && modelConnection(profile.connectionId)
  if (!connection) return
  if (canContinueWithProvider(connection.providerID)) {
    setModelRoleAssignment('design', id)
    return
  }
  const conversationId = history.current.value?.id
  if (conversationId) pendingModel.value = { id, conversationId }
}

function startChatWithModel() {
  const choice = pendingModel.value
  if (
    !choice ||
    modelSelectionDisabled.value ||
    history.current.value?.id !== choice.conversationId
  )
    return
  const editor = getActiveEditorStore()
  void historyAction(async () => {
    await history.newChat()
    if (getActiveEditorStore() === editor) setModelRoleAssignment('design', choice.id)
  }, true)
}

function restoreModelFocus(event: Event) {
  const trigger = panel.value?.querySelector<HTMLButtonElement>(
    '[data-slot="chat-profile-trigger"]'
  )
  if (!trigger || trigger.disabled || trigger.getClientRects().length === 0) return
  event.preventDefault()
  trigger.focus({ preventScroll: true })
}

/**
 * A message written while the agent works waits for it: Enter steers, which the built-in chat
 * takes in once the current tool calls finish, and Alt+Enter waits until all work is done.
 */
function sendOrQueue(message: ChatSubmission, afterWork: boolean) {
  if (twoVersions.value && canRunParallel.value) {
    const unsupported = message.images.length || message.nodes.length || message.files?.length
    if (unsupported) {
      toast.error(ai.value.parallelDesignTextOnly)
      editor.chatDraft.restoreUnsent(message)
      return
    }
    const started = startParallelDesign(
      getActiveEditorStore(),
      message.modelText,
      [ai.value.parallelDesignVersion({ count: 1 }), ai.value.parallelDesignVersion({ count: 2 })],
      history.refresh
    )
    if (!started) {
      toast.error(ai.value.parallelDesignFailed)
      editor.chatDraft.restoreUnsent(message)
      return
    }
    twoVersions.value = false
    return
  }
  if (status.value === 'streaming' || status.value === 'submitted') {
    enqueueMessage(message, afterWork ? 'follow-up' : 'steer')
    return
  }
  void submitMessage(message)
}
// Once a reply ends, what waited goes next, one message per reply; a failed reply keeps them.
function sendNextQueued() {
  const next = takeNextMessage()
  if (next) void submitMessage(next)
}
watch(status, (now, before) => {
  if (now !== 'ready' || before === 'ready' || queueHeld) return
  sendNextQueued()
})
const showContinue = computed(() => {
  if (history.readOnly.value || agentHistoryReadOnly.value) return false
  if (status.value !== 'ready') return false
  if (messages.value.length === 0) return false
  const last = messages.value[messages.value.length - 1]
  const run = chat.value ? runForChat(chat.value) : undefined
  return last.role === 'assistant' && (run?.hitLimit() ?? didHitStepLimit())
})

// Asking again clears the failure, and its notice goes with it.
let failureToast: number | null = null
/** The notice outlives a switch to another tab, whose chat its Retry must not touch. */
function retryFailed(messageId: string | undefined): void {
  if (messageId && chat.value?.messages.at(-1)?.id === messageId) void submission.regenerate()
}
watch(
  () => chatFailure.value?.reason,
  (reason) => {
    if (failureToast !== null) toast.remove(failureToast)
    failureToast = null
    if (!reason) return
    const failedId = chat.value?.messages.at(-1)?.id
    failureToast = toast.error(
      failureMessage.value ?? ai.value.chatRequestFailed,
      failureAction(failedId)
    )
  }
)
function failureAction(failedId: string | undefined): { label: string; run: () => void } {
  const billingURL = cloudBillingURL.value
  if (chatFailure.value?.reason === 'cloud-credits-exhausted' && billingURL) {
    return { label: ai.value.manageCloudPlanAction, run: () => void openExternalLink(billingURL) }
  }
  return failureHasSettingsAction.value
    ? { label: ai.value.openProviderSettingsAction, run: () => openSettingsDialog('ai') }
    : { label: ai.value.retryRequest, run: () => retryFailed(failedId) }
}
watch(
  () => [activeTab.value?.id, activeTab.value?.store.state.preparation] as const,
  async ([tabId, preparation], [previousTabId]) => {
    // Another tab's waiting messages never go to this one, even one that opens still preparing.
    if (tabId !== previousTabId) clearQueuedMessages()
    if (preparation) {
      viewGeneration++
      submission.cancel()
      return
    }
    const generation = ++viewGeneration
    const conversationId = history.current.value?.id
    submission.cancel()
    if (tabId !== previousTabId) chat.value = null
    try {
      await history.initialize()
    } catch {
      if (generation === viewGeneration) {
        chat.value = null
        toast.error(ai.value.chatHistoryFailed)
      }
      return
    }
    // A page switch keeps the document and its conversation, so a running chat stays attached.
    if (
      generation === viewGeneration &&
      (tabId !== previousTabId || history.current.value?.id !== conversationId)
    ) {
      chat.value = history.activeChat.value
    }
  }
)

// A Home submission belongs only to the new document that requested it.
watch(
  homeCreation,
  async (pending) => {
    if (!pending || pending.editor !== getActiveEditorStore()) return
    await nextTick()
    await history.initialize()
    const message = takeHomeCreation(getActiveEditorStore())
    if (message) await submitMessage(message)
  },
  { immediate: true, flush: 'post' }
)

function closeParallel(id?: string) {
  dismissParallelDesign(getActiveEditorStore())
  if (id) openConversation(id)
}

function handleStop() {
  submission.stop()
}
</script>

<template>
  <div
    ref="panel"
    data-test-id="chat-panel"
    :data-docked="docked || undefined"
    class="group/agent flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden select-text data-[docked=true]:gap-2"
  >
    <div
      data-slot="chat-transcript-card"
      class="flex min-h-0 flex-1 flex-col overflow-hidden group-data-[docked=true]/agent:rounded-[20px] group-data-[docked=true]/agent:border group-data-[docked=true]/agent:border-island-border group-data-[docked=true]/agent:bg-panel"
    >
      <slot name="navigation" />
      <component
        :is="docked ? TabsContent : 'div'"
        ref="chatContent"
        :value="docked ? 'chat' : undefined"
        :force-mount="docked || undefined"
        v-show="!docked || activePanel === 'chat'"
        class="flex min-h-0 flex-1 flex-col"
      >
        <ChatParallelDesign
          v-if="parallel"
          :run="parallel"
          @close="closeParallel()"
          @open="closeParallel($event)"
        />
        <template v-else>
          <Teleport
            :to="floatingHistory ?? undefined"
            :disabled="!composerTarget || !floatingHistory"
          >
            <ChatHistory
              :docked="docked && !composerTarget"
              :floating="!!composerTarget"
              :saved="
                history.conversations.value.some((row) => row.id === history.current.value?.id)
              "
              :conversations="historyOptions"
              :copyable-ids="copyableChatIds"
              :selected-id="history.current.value?.id"
              :disabled="history.busy.value"
              @create="historyAction(history.newChat)"
              @select="openConversation($event)"
              @copy-reference="copyHistoryReference"
              @rename="renameConversation"
              @save-trace="saveTrace"
              @delete="historyAction(() => history.remove($event))"
            >
              <template #leading>
                <IconButton
                  v-if="composerTarget"
                  :label="ai.parallelDesignOpen"
                  size="sm"
                  @click="revealConversation"
                >
                  <icon-lucide-chevron-up class="size-3 text-muted" />
                </IconButton>
              </template>
              <template #actions>
                <ChatFollowAgentsToggle v-if="!composerTarget" />
                <IconButton
                  v-else-if="showParallelToggle"
                  :label="ai.parallelDesignToggle({ provider: 'Codex' })"
                  size="sm"
                  toggle
                  :active="twoVersions"
                  :disabled="submission.busy.value || history.busy.value"
                  @click="twoVersions = !twoVersions"
                >
                  <icon-lucide-columns-2 class="size-3.5" />
                </IconButton>
              </template>
            </ChatHistory>
          </Teleport>
          <p v-if="history.storageError.value" role="alert" class="px-3 py-2 text-xs text-error">
            {{ ai.chatStorageFailed }}
          </p>
          <ChatProviderSetup
            v-if="!docked && !isConfigured"
            :size="inDrawer ? 'compact' : undefined"
            :ui="
              inDrawer
                ? {
                    root: 'items-start overflow-y-auto py-1',
                    icon: 'hidden',
                    action: 'mt-1'
                  }
                : undefined
            "
          />

          <template v-if="isConfigured || messages.length">
            <p
              v-if="history.current.value?.interrupted && status === 'ready'"
              role="status"
              class="px-3 py-2 text-xs text-muted"
            >
              {{ ai.chatInterrupted }}
            </p>
            <ChatTranscript
              :messages="transcript"
              :status="status"
              :show-continue="showContinue"
              :queued="queuedMessages"
              :steers="!providerID.startsWith('acp:') && providerID !== 'harness:pi'"
              @remove-queued="removeQueuedMessage"
              :nodes-live="!history.readOnly.value"
              :interactive="chat !== null && !submission.busy.value"
              :retry-unanswered="canRetrySavedRequest"
              @regenerate="submission.regenerate"
              @revert="(messageId) => submission.revert(messageId)"
              @restore="(messageId) => submission.restore(messageId)"
              @edit="(messageId, text) => submission.resend(messageId, text)"
              @continue="
                submission.submit({
                  modelText: 'Continue where you left off',
                  displayText: 'Continue where you left off',
                  images: [],
                  nodes: []
                })
              "
            />

            <p v-if="agentHistoryReadOnly" role="status" class="px-3 py-2 text-xs text-muted">
              {{ ai.chatAgentReadOnly }}
            </p>
            <ChatHistoryOrigin
              v-if="history.readOnly.value && history.current.value"
              :key="history.current.value.id"
              :origin="history.current.value"
            />
            <ChatRunLocation
              v-if="runLocation"
              :agent="runLocation.agent"
              :page="runLocation.page"
              @open="runLocation.open"
            />
          </template>
        </template>
      </component>
      <TabsContent
        v-if="docked"
        value="chat-history"
        :force-mount="true"
        :hidden="activePanel !== 'chat-history'"
        class="flex min-h-0 flex-1 flex-col"
      >
        <div
          class="flex items-center justify-between gap-2 border-b border-border/50 px-3 pt-2.5 pb-3.5"
        >
          <h2 class="text-[13px] font-medium text-surface">{{ ai.chatHistory }}</h2>
          <AppButton
            size="md"
            variant="outline"
            :aria-label="ai.newChat"
            :disabled="history.busy.value"
            @click="historyAction(history.newChat, true)"
          >
            <template #leading><icon-lucide-plus /></template>
            {{ menu.new }}
          </AppButton>
        </div>
        <ChatHistoryList
          inline
          :conversations="savedChats"
          :copyable-ids="copyableChatIds"
          :selected-id="history.current.value?.id"
          :disabled="history.busy.value"
          @select="openConversation($event, true)"
          @copy-reference="copyHistoryReference"
        />
      </TabsContent>
      <slot name="panel" />
    </div>
    <Teleport :to="composerTarget ?? undefined" :disabled="!composerTarget">
      <div
        v-show="!composerTarget || !parallel"
        ref="composer"
        data-test-id="chat-composer-dock"
        :data-browser-element-drop="chatInput ? '' : undefined"
        :data-in-drawer="inDrawer || undefined"
        :data-docked="docked || undefined"
        :data-canvas-obstacle="composerTarget ? '' : undefined"
        :data-editor-input-surface="composerTarget ? '' : undefined"
        class="group/agent flex min-w-0 shrink-0 flex-col select-text data-[in-drawer]:max-h-full"
        :class="
          composerTarget
            ? '@container/composer pointer-events-auto w-full max-w-[624px] rounded-[24px] border border-island-border bg-panel-secondary p-[3px] shadow-[0_4px_16px_#0000000d] [[data-theme=light]_&]:bg-[#f6f6f6] [[data-theme=light]_&]:[--color-island-border:#e4e4e7] [[data-theme=light]_&]:[--color-muted:#71717a] [[data-theme=light]_&]:[--chat-placeholder:#808080]'
            : 'data-[docked=true]:gap-2'
        "
      >
        <div v-show="composerTarget" ref="floatingHistory" />
        <ChatProviderSetup
          v-if="docked && !isConfigured"
          :fill="false"
          size="compact"
          :class="
            composerTarget ? 'px-2' : 'shrink-0 rounded-[20px] border border-island-border bg-panel'
          "
          :ui="{
            root: composerTarget ? 'min-h-0 px-1 py-2' : 'min-h-[110px] px-4 py-3',
            content: 'w-full max-w-none items-start text-left',
            icon: 'hidden',
            action: 'mt-3 justify-start'
          }"
        />
        <div v-if="!composerTarget && showParallelToggle" class="flex justify-end px-2">
          <AppButton
            size="sm"
            :variant="twoVersions ? 'outline' : 'ghost'"
            :aria-pressed="twoVersions"
            :disabled="submission.busy.value || history.busy.value"
            @click="twoVersions = !twoVersions"
          >
            <template #leading><icon-lucide-columns-2 /></template>
            {{ ai.parallelDesignToggle({ provider: 'Codex' }) }}
          </AppButton>
        </div>
        <ChatInput
          v-if="isConfigured && !parallel && !agentHistoryReadOnly && !history.readOnly.value"
          ref="chatInput"
          :compact="!!composerTarget"
          :status="status"
          :dragging="draggingImages"
          :disabled="submission.busy.value || history.busy.value"
          @submit="sendOrQueue"
          @stop="handleStop"
          @interrupt="handleStop"
          @error="toast.error"
          @select-model="selectModel"
        />
        <template v-else-if="!parallel && !history.readOnly.value">
          <ChatDraftAttachments
            v-if="
              !isConfigured &&
              !agentHistoryReadOnly &&
              (draftImages.length || draftTextFiles.length)
            "
            class="px-3"
            :images="draftImages"
            :text-files="draftTextFiles"
            @remove-image="removeImage"
            @remove-text-file="removeTextFile"
          />
          <div class="flex justify-end px-3 pb-2">
            <ChatProfileSelect :disabled="modelSelectionDisabled" @select="selectModel" />
          </div>
        </template>
      </div>
    </Teleport>

    <ChatPermissionDialog v-if="isConfigured || messages.length" />
    <AppConfirmationDialog
      v-model:open="confirmModelSwitch"
      :heading="`${ai.newChat} · ${pendingModel ? (modelProfile(pendingModel.id)?.name ?? '') : ''}`"
      :description="ai.chatSwitchAgent"
      :cancel-label="common.cancel"
      :confirm-label="ai.newChat"
      @confirm="startChatWithModel"
      @close-auto-focus="restoreModelFocus"
    />
  </div>
</template>
