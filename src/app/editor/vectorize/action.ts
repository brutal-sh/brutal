import { preprocessForVectorize, svgToVectorPaths } from '@open-pencil/core/vector'
import type { Fill, SceneNode } from '@open-pencil/scene-graph'
import { commonMessages } from '@open-pencil/vue/i18n'

import type { EditorStore } from '@/app/editor/active-store'
import { notificationMessages } from '@/app/i18n/notifications'
import { openSettingsDialog } from '@/app/settings/dialog'
import { toast } from '@/app/shell/ui'

import { resolveVectorizeCredential } from './credentials'
import { vectorizeProviderID } from './preferences'
import { getVectorizeProvider } from './providers'
import { VectorizeAuthError, type VectorizeProvider } from './types'

const activeTraces = new WeakMap<EditorStore['graph'], AbortController>()
const ERROR_MAX_LENGTH = 240

function imageFill(node: SceneNode): Fill | null {
  if (node.type !== 'RECTANGLE' || node.childIds.length > 0 || node.fills.length !== 1) return null
  const fill = node.fills[0]
  return fill.type === 'IMAGE' && fill.imageHash ? fill : null
}

export function canVectorizeImageNode(store: EditorStore): boolean {
  if (store.state.readOnly || store.state.selectedIds.size !== 1 || activeTraces.has(store.graph))
    return false
  const nodeId = store.state.selectedIds.values().next().value
  if (!nodeId) return false
  const node = store.graph.getNode(nodeId)
  return Boolean(node && imageFill(node))
}

export function cancelVectorization(store: EditorStore): boolean {
  const operation = activeTraces.get(store.graph)
  if (!operation) return false
  operation.abort()
  return true
}

function vectorizeErrorMessage(error: unknown): string {
  let message = 'Vectorization failed'
  if (error instanceof TypeError) message = error.message || 'Network request failed'
  else if (error instanceof Error) message = error.message
  return message.length <= ERROR_MAX_LENGTH ? message : `${message.slice(0, ERROR_MAX_LENGTH)}…`
}

async function traceImage(
  store: EditorStore,
  node: SceneNode,
  bytes: Uint8Array,
  provider: VectorizeProvider | null,
  signal: AbortSignal
) {
  if (!provider) {
    const { traceLocalImage } = await import('./local')
    return traceLocalImage(store, node, bytes, signal)
  }
  const key = await resolveVectorizeCredential(provider.id)
  signal.throwIfAborted()
  if (!key) {
    toast.error(notificationMessages.get().vectorizeCredentialRequired({ provider: provider.name }))
    openSettingsDialog('services')
    return null
  }
  const prepared = preprocessForVectorize(bytes, () => store.renderer?.ck ?? null)
  if (!prepared) throw new Error('Could not prepare this image for vectorization')
  return provider.vectorize(prepared.pngBytes, key, signal)
}

function applyTrace(
  store: EditorStore,
  id: string,
  imageHash: string,
  svg: string,
  retainOriginal: boolean
) {
  if (store.state.readOnly) return
  const currentNode = store.graph.getNode(id)
  const currentFill = currentNode ? imageFill(currentNode) : null
  if (!currentNode || currentFill?.type !== 'IMAGE' || currentFill.imageHash !== imageHash) {
    throw new Error('The image changed before vectorization finished')
  }
  const vectorized = svgToVectorPaths(svg, {
    width: currentNode.width,
    height: currentNode.height
  })
  if (!vectorized?.paths.length) throw new Error('The vectorizer returned no editable paths')

  const frameId = store.replaceNodeWithVectorFrame(currentNode.id, vectorized, retainOriginal)
  if (!frameId) throw new Error('Could not replace this image with vector layers')
  toast.info(notificationMessages.get().imageConvertedToVectors)
}

export async function vectorizeImageNode(store: EditorStore, nodeId: string): Promise<void> {
  if (store.state.readOnly || activeTraces.has(store.graph)) return
  const node = store.graph.getNode(nodeId)
  const fill = node ? imageFill(node) : null
  if (!node || fill?.type !== 'IMAGE' || !fill.imageHash) return

  const graph = store.graph
  const method = vectorizeProviderID.value
  const provider = method === 'local' ? null : getVectorizeProvider(method)
  const imageBytes = graph.images.get(fill.imageHash)
  if (!imageBytes) {
    toast.error(notificationMessages.get().vectorizeImageMissing)
    return
  }
  const controller = new AbortController()
  activeTraces.set(graph, controller)
  const progress = toast.startProgress(notificationMessages.get().vectorizingImage, {
    action: { label: commonMessages.get().cancel, run: () => controller.abort() }
  })
  try {
    const svg = await traceImage(store, node, imageBytes, provider, controller.signal)
    if (!svg || controller.signal.aborted || graph !== store.graph) return
    applyTrace(store, node.id, fill.imageHash, svg, method === 'local')
  } catch (error) {
    if (controller.signal.aborted) return
    if (error instanceof VectorizeAuthError) {
      toast.error(notificationMessages.get().vectorizeCredentialFailed({ error: error.message }))
      openSettingsDialog('services')
    } else {
      toast.error(
        notificationMessages.get().vectorizeFailed({
          provider: provider?.name ?? 'Local',
          error: vectorizeErrorMessage(error)
        })
      )
    }
  } finally {
    activeTraces.delete(graph)
    progress.dismiss()
  }
}
