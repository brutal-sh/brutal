import { isPlainObject } from 'es-toolkit'

import { executeAtomicTool, isEmptyDocumentChange, type DocumentChange } from '@open-pencil/core'
import type { FigmaAPI } from '@open-pencil/core/figma-api'
import {
  isAtomicTool,
  toolChangesDocument,
  toolFailure,
  type ToolDef
} from '@open-pencil/core/tools'

import {
  AI_UNDO_PREFIX,
  markRunChange,
  moveRunToPage,
  recordRunBaseline,
  recordRunUndoEntry,
  type Run
} from '@/app/ai/reply/run'
import { touchedNodeIds } from '@/app/automation/agents'
import { AUTOMATION_UNDO_LABEL, loadAtomicToolFonts } from '@/app/automation/execution/editor'
import type { EditorStore } from '@/app/editor/active-store'
import { ensureGraphFonts } from '@/app/editor/fonts'

import { recordToolChange } from './changes/capture'
import { changedLayerIds } from './changes/layers'
import { createMutex } from './mutex'
import { selectInEditor } from './selection'

/** The reply a call belongs to: its run, and the call's id in the reply's transcript. */
export interface ReplyCall {
  run: Run
  toolCallId: string
}

/** One call of an Brutal tool, from the built-in chat, a coding agent, or another client. */
export interface EditorToolCall {
  store: EditorStore
  figma: FigmaAPI
  def: ToolDef
  args: Record<string, unknown>
  /** The chat reply the call belongs to; a call from an outside client belongs to none. */
  reply?: ReplyCall | null
  /** What a call outside a reply labels its undo entry with, such as `Agent` or `WebMCP`. */
  source?: string
  signal?: AbortSignal
  /** False once the call's document closed, so a late edit is not drawn. */
  isLive?: () => boolean
}

export const STOPPED_BEFORE_CALL = 'Stopped before this call ran; nothing was changed.'

/** Each document's edits run one at a time, since whole-page snapshots must not interleave. */
const editLocks = new WeakMap<EditorStore, () => Promise<() => void>>()

function editLock(store: EditorStore): () => Promise<() => void> {
  let lock = editLocks.get(store)
  if (!lock) {
    lock = createMutex()
    editLocks.set(store, lock)
  }
  return lock
}

/**
 * The page a call writes to: a parent or a replaced layer on another page puts the new layers
 * there, so that page lays out, loads their fonts, and records the change.
 */
function writtenPageId(figma: FigmaAPI, args: Record<string, unknown>): string {
  // As render places it: a replaced layer's parent wins over parent_id.
  const nodeId = args.replace_id ?? args.parent_id
  const page =
    typeof nodeId === 'string'
      ? figma.graph.closest(nodeId, (node) => node.type === 'CANVAS')
      : undefined
  return page?.id ?? figma.currentPageId
}

async function execute(call: EditorToolCall, pageId: string): Promise<unknown> {
  const { store, figma, def, args } = call
  return store.runMutationWithLayout(
    () => def.execute(figma, args),
    pageId,
    async () => {
      const page = store.graph.getNode(pageId)
      if (page) await ensureGraphFonts(store.graph, page.childIds, store.renderer)
    }
  )
}

/** Records a reply's call once it ran: its undo entry, its change, and where its agent worked. */
async function recordReplyCall(
  call: EditorToolCall,
  reply: ReplyCall,
  recorded: {
    change: DocumentChange
    undoBefore: ReturnType<EditorStore['undo']['peekUndo']>
    viewPageId: string
  }
): Promise<void> {
  const { change, undoBefore, viewPageId } = recorded
  const { store, figma, def } = call
  const { run, toolCallId } = reply
  if (!isEmptyDocumentChange(change)) run.changedCalls.add(toolCallId)
  recordRunUndoEntry(store, run, { tool: def.name, toolCallId }, undoBefore)
  // View tools (selection, viewport, pages) cannot change the document.
  if (toolChangesDocument(def)) {
    try {
      recordToolChange(store, toolCallId, change)
    } catch (error) {
      // The change record is a review aid; the edit and its undo entry already stand.
      console.warn('Could not record AI tool change', error)
    }
    // The agent shows where it edited, even on another page; layers the result names refine
    // this once the call returns.
    markRunChange(store, change, run)
  }
  // `switch_page` moves the run, and the user's view with it.
  if (figma.currentPageId !== viewPageId) await moveRunToPage(store, run, figma.currentPageId)
}

function canShowCommittedEdit(
  call: EditorToolCall,
  graph: EditorStore['graph'],
  reply: ReplyCall | null
): boolean {
  return call.store.graph === graph && !call.signal?.aborted && reply?.run.active !== false
}

/** Applies the tool while its document's lock is held; document edits record history. */
async function applyTool(call: EditorToolCall, reply: ReplyCall | null): Promise<unknown> {
  if (call.def.name === 'select_nodes') return selectInEditor(call)
  const { store, figma, def, args } = call
  const viewPageId = figma.currentPageId
  const pageId = writtenPageId(figma, args)
  const editing = toolChangesDocument(def)
  // A reply's first edit to a page keeps the whole page, which `changeBaseline` diffs.
  if (reply && editing && !reply.run.baselines.has(pageId)) {
    recordRunBaseline(reply.run, store.snapshotPage(pageId))
  }
  const prefix = reply ? AI_UNDO_PREFIX : (call.source ?? AUTOMATION_UNDO_LABEL)
  const undoBefore = store.undo.peekUndo()
  const recorded: { change?: DocumentChange } = {}
  const targetGraph = store.graph
  const targets = editing ? touchedNodeIds(store, args, undefined) : []
  const options = {
    label: `${prefix}: ${def.name}`,
    pageId,
    onRecorded: (change: DocumentChange) => {
      recorded.change = change
    }
  }
  let succeeded = false
  if (targets.length > 0) store.aiMarkActive(targets)
  try {
    let result: unknown
    if (isAtomicTool(def)) {
      // An atomic tool commits its own step at once; loading its fonts after is not part of it.
      result = store.recordEdit({ ...options, push: false }, () =>
        executeAtomicTool(store, figma, def, args, {
          label: prefix,
          signal: call.signal,
          isLive: call.isLive
        })
      )
      await loadAtomicToolFonts(store, figma, args, { isLive: call.isLive })
    } else {
      result = await store.recordEditAsync(options, () => execute(call, pageId))
    }
    succeeded = !(isPlainObject(result) && typeof result.error === 'string')
    return result
  } finally {
    if (targets.length > 0) store.aiClearActive()
    if (editing && succeeded && recorded.change && canShowCommittedEdit(call, targetGraph, reply)) {
      store.aiFlashDone(changedLayerIds(store.graph, recorded.change))
    }
    if (reply && recorded.change) {
      await recordReplyCall(call, reply, { change: recorded.change, undoBefore, viewPageId })
    }
  }
}

/**
 * Runs one call of an Brutal tool. An edit runs alone in its document, is recorded as one
 * undo entry, and, for a call that belongs to a chat reply, joins the reply's run so the reply
 * can revert it and the transcript shows what it changed.
 */
export async function runEditorTool(call: EditorToolCall): Promise<unknown> {
  const { store, figma, def, args } = call
  if (!def.mutates) return def.execute(figma, args)
  // Fonts load before the edit takes its turn, so an edit never waits on the network.
  try {
    await def.loadFonts(figma, args)
  } catch (error) {
    return toolFailure(error)
  }
  const reply = call.reply ?? null
  const release = await editLock(store)()
  // Whatever fails from here, the lock and the reply's count of running tools are released.
  let began = false
  try {
    // Cancelled while waiting for its turn, as a WebMCP call can be: nothing is edited.
    call.signal?.throwIfAborted()
    // Stopped while waiting for its turn: the reply is over, so nothing more is edited.
    if (reply && !reply.run.active) return { error: STOPPED_BEFORE_CALL }
    if (reply) {
      reply.run.beginTool()
      began = true
    }
    return await applyTool(call, reply)
  } finally {
    release()
    if (began) reply?.run.endTool()
  }
}
