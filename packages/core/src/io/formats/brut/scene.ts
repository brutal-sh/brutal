import * as v from 'valibot'

import type { SceneGraph } from '@open-pencil/scene-graph'

import { deserializeSceneGraph, serializeSceneGraph } from '#core/kiwi/fig/parse/transfer'
import { encodeSceneValue } from '#core/scene-value'

import { nativeSceneEnvelopeSchema, nativeSceneVersion } from './schema'

export function writeNativeScene(graph: SceneGraph): string {
  return JSON.stringify({
    format: 'brutal',
    version: nativeSceneVersion,
    scene: encodeSceneValue(serializeSceneGraph(graph), true)
  })
}

function assertSceneTree(graph: SceneGraph): void {
  const root = graph.getNode(graph.rootId)
  if (root?.parentId !== null || !graph.getPages().length)
    throw new Error('The Brutal document has no valid root or pages.')
  const visited = new Set<string>()
  const pending = [root]
  for (const node of pending) {
    if (visited.has(node.id)) throw new Error('The Brutal document has a repeated layer.')
    visited.add(node.id)
    for (const childId of node.childIds) {
      const child = graph.getNode(childId)
      if (!child || child.id !== childId || child.parentId !== node.id)
        throw new Error('The Brutal document has an invalid layer reference.')
      pending.push(child)
    }
  }
  if (visited.size !== graph.nodes.size) throw new Error('The Brutal document has detached layers.')
}

export function readNativeScene(envelope: unknown): SceneGraph {
  const parsed = v.safeParse(nativeSceneEnvelopeSchema, envelope)
  if (!parsed.success) throw new Error('Invalid Brutal document scene.')
  const data = parsed.output.scene
  if (new Set(data.nodes.map(([id]) => id)).size !== data.nodes.length)
    throw new Error('The Brutal document contains duplicate layer IDs.')
  const graph = deserializeSceneGraph(data)
  assertSceneTree(graph)
  return graph
}
