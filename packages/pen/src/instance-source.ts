import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { findInstanceAncestor } from '@open-pencil/scene-graph/instances'
import {
  copiedComponentLayerId,
  hasInstanceOverride,
  INSTANCE_SUBTREE_REPLACEMENT
} from '@open-pencil/scene-graph/instances/overrides'

/** A nested component swap changes what it shows, while the enclosing instance retains its source layer. */
export function instanceLayerSourceId(graph: SceneGraph, layer: SceneNode): string | undefined {
  if (layer.parentId) {
    const enclosing = findInstanceAncestor(graph, layer.parentId)
    if (enclosing) return copiedComponentLayerId(enclosing.instanceOverrides, enclosing.id, layer)
  }
  return layer.componentId ?? undefined
}

export function isLocalInstanceReplacement(graph: SceneGraph, layer: SceneNode): boolean {
  const owner = layer.parentId ? findInstanceAncestor(graph, layer.parentId) : undefined
  return (
    !!owner &&
    hasInstanceOverride(owner.instanceOverrides, owner.id, layer.id, INSTANCE_SUBTREE_REPLACEMENT)
  )
}

export function instanceLayerOrigin(
  graph: SceneGraph,
  layer: SceneNode,
  matches: (source: SceneNode) => boolean
): SceneNode | undefined {
  const seen = new Set<string>()
  for (let source: SceneNode | undefined = layer; source && !seen.has(source.id);) {
    if (matches(source)) return source
    seen.add(source.id)
    const id = instanceLayerSourceId(graph, source)
    source = id ? graph.getNode(id) : undefined
  }
  return undefined
}
