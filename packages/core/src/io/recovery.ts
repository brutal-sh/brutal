import * as v from 'valibot'

import type { SceneGraph } from '@open-pencil/scene-graph'

import {
  cloneSceneGraphForFigExport,
  deserializeSceneGraph,
  serializeSceneGraph,
  type SerializedSceneGraph
} from '#core/kiwi/fig/parse/transfer'
import { hasPendingReaderPages, populateReaderExport } from '#core/kiwi/fig/session/document-state'

/** Local checkpoint for editable scene data that Figma cannot represent. */
export interface EditorRecoveryGraph {
  readonly encoding: 'brutal-scene-v1'
  readonly state: SerializedSceneGraph
}

export function captureRecoveryGraph(graph: SceneGraph): EditorRecoveryGraph {
  const source = hasPendingReaderPages(graph) ? cloneSceneGraphForFigExport(graph) : graph
  if (source !== graph) populateReaderExport(graph, source)
  return { encoding: 'brutal-scene-v1', state: structuredClone(serializeSceneGraph(source)) }
}

export function restoreRecoveryGraph(checkpoint: EditorRecoveryGraph): SceneGraph {
  if (!v.is(v.literal('brutal-scene-v1'), checkpoint.encoding))
    throw new Error('Unsupported backup format.')
  const graph = deserializeSceneGraph(checkpoint.state)
  if (!graph.getNode(graph.rootId) || !graph.getPages().length)
    throw new Error('The backup is missing its document or pages.')
  return graph
}
