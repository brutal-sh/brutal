import type { UIMessage } from 'ai'
import { omit } from 'es-toolkit'
import { computed, ref, shallowRef } from 'vue'

import type { ACPAgentID } from '@open-pencil/core/constants'

import { matchesUnansweredTurn } from './continuation'
import { chatDocumentId, resolveChatDocumentId, type ChatDocumentEditor } from './document'
import { createConversationStore } from './idb'
import { restoreMessages } from './messages'
import { createHistoryPersistence } from './persistence'
import { createHistorySession } from './session'
import type {
  AgentSessionRef,
  Conversation,
  ConversationMeta,
  ConversationStore,
  HistoryChat,
  HistoryRuntime
} from './types'

/** Coordinates document ownership and serialized public conversation actions. */
export function createConversationHistory<TChat extends HistoryChat>(
  runtime: HistoryRuntime<TChat>,
  store: ConversationStore = createConversationStore()
) {
  const current = shallowRef<Conversation | null>(null)
  const activeChat = shallowRef<TChat | null>(null)
  const messages = shallowRef<UIMessage[]>([])
  const conversations = ref<ConversationMeta[]>([])
  const readOnly = ref(false)
  /** The live chat's agent could not continue the saved session, so that chat takes no more. */
  const chatEnded = ref(false)
  const busy = ref(false)
  let ownerRecoveryId: string | null = null
  // Weak, so the history does not keep a closed document's editor alive.
  let owner: WeakRef<ChatDocumentEditor> | null = null
  let operation: Promise<unknown> = Promise.resolve()
  const session = createHistorySession(() => runtime.resetChat())
  const background = new Map<
    string,
    {
      chat: TChat
      snapshot: typeof current
      session: ReturnType<typeof createHistorySession>
      flush: () => Promise<void>
    }
  >()
  const { flush, storageError } = createHistoryPersistence({
    store,
    current,
    messages,
    readOnly,
    refresh,
    content: () => ({
      messages: session.chat?.messages ?? messages.value,
      interrupted: session.interrupted
    })
  })

  function serialize<T>(run: () => Promise<T>): Promise<T> {
    const next = operation.then(async () => {
      busy.value = true
      try {
        return await run()
      } finally {
        busy.value = false
      }
    })
    operation = next.catch(() => undefined)
    return next
  }

  async function refresh() {
    conversations.value = await store.list()
  }
  async function detach() {
    await session.detach(flush)
    activeChat.value = null
    chatEnded.value = false
  }

  async function leaveConversation() {
    const chat = activeChat.value
    const conversation = current.value
    if (
      !runtime.restoreDirectChat ||
      owner?.deref() !== runtime.getEditor() ||
      !chat ||
      !conversation ||
      readOnly.value ||
      conversation.backend !== 'direct' ||
      (chat.status !== 'submitted' && chat.status !== 'streaming')
    )
      return detach()

    // Snapshot while the original conversation still owns the foreground save and selection.
    await flush()
    await runtime.resetChat()
    const snapshot = shallowRef(current.value)
    const parked = createHistorySession(async () => undefined)
    const persistence = createHistoryPersistence({
      store,
      current: snapshot,
      messages: shallowRef([]),
      readOnly: ref(false),
      select: false,
      refresh,
      content: () => ({
        messages: chat.messages,
        interrupted:
          parked.wasInterrupted || chat.status === 'submitted' || chat.status === 'streaming'
      })
    })
    parked.restoreInterrupted(session.wasInterrupted)
    parked.attach(chat, persistence.flush)
    background.set(conversation.id, { chat, snapshot, session: parked, flush: persistence.flush })
    session.release()
    activeChat.value = null
    chatEnded.value = false
  }

  async function stopBackground(id: string) {
    const parked = background.get(id)
    if (!parked) return
    await parked.session.detach(parked.flush)
    background.delete(id)
  }

  async function stopBackgroundChats() {
    await Promise.all([...background.keys()].map(stopBackground))
  }

  async function restoreBackground(id: string) {
    const parked = background.get(id)
    if (!parked) return
    // A background write cannot mark itself selected or race a resumed writer.
    parked.session.release()
    try {
      await parked.flush()
      const snapshot = parked.snapshot.value
      if (!snapshot) throw new Error('Missing saved conversation for a running reply')
      await activate(snapshot)
    } catch (error) {
      parked.session.attach(parked.chat, parked.flush)
      throw error
    }
    session.restoreInterrupted(parked.session.wasInterrupted)
    runtime.restoreDirectChat?.(parked.chat)
    session.attach(parked.chat, flush)
    activeChat.value = parked.chat
    background.delete(id)
  }

  async function activate(conversation: Conversation) {
    const editor = runtime.getEditor()
    owner = new WeakRef(editor)
    ownerRecoveryId = editor.getRecoveryId()
    session.restoreInterrupted(conversation.interrupted)
    readOnly.value = conversation.documentId !== chatDocumentId(editor)
    current.value = conversation
    messages.value = restoreMessages(conversation.messages)
    if (conversation.messages.length || conversation.titleSource !== 'fallback') {
      await store.select(conversation.documentId, conversation.id)
    }
  }

  async function createDraft() {
    const editor = runtime.getEditor()
    const now = new Date().toISOString()
    await activate({
      id: crypto.randomUUID(),
      documentId: await resolveChatDocumentId(editor, store),
      documentName: editor.state.documentName,
      title: '',
      titleSource: 'fallback',
      createdAt: now,
      updatedAt: now,
      profileId: runtime.profileId(),
      backend: runtime.backend(),
      interrupted: false,
      messages: []
    })
    await refresh()
  }

  function isIdentityChange(editor: ChatDocumentEditor, documentId: string) {
    return (
      owner?.deref() === editor &&
      ownerRecoveryId === editor.getRecoveryId() &&
      current.value &&
      !readOnly.value &&
      current.value.documentId !== documentId
    )
  }

  async function reassignDocument(editor: ChatDocumentEditor, documentId: string) {
    if (!current.value) return
    await stopBackgroundChats()
    await flush()
    await store.reassignDocument(current.value.documentId, documentId, editor.state.documentName)
    current.value = { ...current.value, documentId, documentName: editor.state.documentName }
    await refresh()
  }

  async function loadDocument() {
    const editor = runtime.getEditor()
    const documentId = await resolveChatDocumentId(editor, store)
    if (isIdentityChange(editor, documentId)) await reassignDocument(editor, documentId)
    if (current.value?.documentId === documentId && owner?.deref() === editor) {
      readOnly.value = false
      owner = new WeakRef(editor)
      ownerRecoveryId = editor.getRecoveryId()
      return
    }
    await stopBackgroundChats()
    await detach()
    const id = await store.getSelected(documentId)
    const conversation = id ? await store.read(id) : null
    if (conversation?.documentId === documentId) await activate(conversation)
    else await createDraft()
    await refresh()
  }

  /** The saved agent session the chat's agent continues, when it is that agent's. */
  function resumableSession(
    conversation: Conversation | null,
    agent = runtime.resumingAgent()
  ): AgentSessionRef | null {
    const saved = conversation?.agentSession
    return saved?.id && saved.agent === agent ? saved : null
  }

  function canContinueWith(backend: ConversationMeta['backend'], agent: ACPAgentID | null) {
    const conversation = current.value
    return (
      !conversation?.messages.length ||
      resumableSession(conversation, agent) !== null ||
      (backend === 'direct' && conversation.backend === 'direct')
    )
  }

  const continuesAgentSession = computed(() => resumableSession(current.value) !== null)
  /**
   * A saved transcript no chat can continue: it ran on an external agent, or the chat now runs on
   * one, and that agent does not continue its saved session.
   */
  const agentReadOnly = computed(() => !canContinueWith(runtime.backend(), runtime.resumingAgent()))

  /** Saves or forgets the session a conversation's agent runs in, while it is current. */
  function recordAgentSession(conversationId: string, agentSession: AgentSessionRef | null) {
    const conversation = current.value
    if (!conversation || conversation.id !== conversationId) return
    const saved = conversation.agentSession
    if (saved?.agent === agentSession?.agent && saved?.id === agentSession?.id) return
    current.value = agentSession
      ? { ...conversation, agentSession }
      : omit(conversation, ['agentSession'])
    void flush().catch(() => undefined)
  }

  function ownsRequest(editor: ChatDocumentEditor, unansweredId?: string): boolean {
    if (runtime.getEditor() !== editor) return false
    if (!unansweredId) return true
    return matchesUnansweredTurn(activeChat.value?.messages ?? messages.value, unansweredId)
  }

  function ensureChat(unansweredId?: string) {
    const editor = runtime.getEditor()
    return serialize(async () => {
      if (readOnly.value && owner?.deref() === editor) return null
      await loadDocument()
      if (!ownsRequest(editor, unansweredId)) return null
      const resume = resumableSession(current.value)
      if (chatEnded.value) await detach()
      if (!session.chat && agentReadOnly.value) return null
      const conversation = current.value
      const backend = runtime.backend()
      const profileId = runtime.profileId()
      // Only a session that sees the whole conversation is saved to continue it.
      const recordsFor =
        conversation && (resume !== null || !messages.value.length) ? conversation.id : null
      const next = await runtime.ensureChat(messages.value, conversation?.id, {
        resume,
        record: (agentSession) => {
          if (recordsFor !== null) recordAgentSession(recordsFor, agentSession)
          // The resume failed; the conversation turns read-only once its failure is shown.
          if (agentSession === null && conversation?.id === current.value?.id)
            chatEnded.value = true
        }
      })
      if (runtime.getEditor() !== editor) {
        await next?.stop()
        await runtime.resetChat()
        return null
      }
      if (!next) return null
      session.attach(next, flush)
      activeChat.value = next
      // An empty draft may predate the provider selection, for example after initial setup.
      if (conversation && !messages.value.length) {
        current.value = { ...conversation, backend, profileId }
      }
      // A session that missed what this chat adds must not be continued; kept until the chat starts.
      if (conversation?.agentSession && resume === null) recordAgentSession(conversation.id, null)
      return next
    })
  }

  function initialize() {
    return serialize(loadDocument)
  }
  function newChat() {
    return serialize(async () => {
      await leaveConversation()
      await createDraft()
    })
  }
  function open(id: string, { sourceDocumentId }: { sourceDocumentId?: string } = {}) {
    return serialize(async () => {
      const editor = runtime.getEditor()
      const stillInSource = () =>
        !sourceDocumentId ||
        (runtime.getEditor() === editor && chatDocumentId(editor) === sourceDocumentId)
      if (!stillInSource()) return
      if (
        current.value?.id === id &&
        (!sourceDocumentId || (owner?.deref() === editor && !readOnly.value))
      ) {
        return
      }
      if (background.has(id)) {
        if (owner?.deref() === editor) {
          await leaveConversation()
          if (stillInSource()) await restoreBackground(id)
          return
        }
        await stopBackground(id)
      }
      const conversation = await store.read(id)
      if (!conversation || (sourceDocumentId && conversation.documentId !== sourceDocumentId))
        return
      if (!stillInSource()) return
      await leaveConversation()
      if (stillInSource()) await activate(conversation)
    })
  }
  function rename(id: string, title: string) {
    return serialize(async () => {
      if (current.value?.id === id && current.value.messages.length === 0 && title.trim()) {
        current.value = { ...current.value, title: title.trim(), titleSource: 'manual' }
        await flush()
      }
      const parked = background.get(id)
      await store.rename(id, title)
      if (parked?.snapshot.value && title.trim()) {
        parked.snapshot.value = {
          ...parked.snapshot.value,
          title: title.trim(),
          titleSource: 'manual'
        }
        await parked.flush()
      }
      if (current.value?.id === id && title.trim())
        current.value = { ...current.value, title: title.trim(), titleSource: 'manual' }
      await refresh()
    })
  }
  function remove(id: string) {
    return serialize(async () => {
      if (current.value?.id === id) {
        await detach()
        current.value = null
        messages.value = []
      }
      await stopBackground(id)
      await store.remove(id)
      if (!current.value) await createDraft()
      await refresh()
    })
  }

  function closeEditor(editor: ChatDocumentEditor) {
    return serialize(async () => {
      if (owner?.deref() !== editor) return
      await stopBackgroundChats()
      await detach()
      current.value = null
      messages.value = []
      owner = null
      ownerRecoveryId = null
    })
  }

  return {
    activeChat,
    closeEditor,
    current,
    messages,
    conversations,
    readOnly,
    continuesAgentSession,
    canContinueWith,
    agentReadOnly,
    chatEnded,
    busy,
    storageError,
    initialize,
    refresh,
    ensureChat,
    flush,
    newChat,
    open,
    rename,
    remove
  }
}
