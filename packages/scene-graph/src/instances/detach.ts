import type { SceneGraph } from '../graph'
import type { SceneNode } from '../types'
import { instanceMainComponent } from './main-component'
import {
  copiedComponentLayerId,
  createInstanceOverrideState,
  setInstanceOverride
} from './overrides'

/** Keep the copied layers, but make their links relative to the surviving instance. */
function retainInstance(graph: SceneGraph, instance: SceneNode, outer: SceneNode): boolean {
  const mainId = instanceMainComponent(graph, instance)?.id
  if (!mainId) return false
  const overrides = createInstanceOverrideState()
  const previous = instance.instanceOverrides

  function keepClaims(node: SceneNode, fields: ReadonlyMap<string, unknown> | undefined) {
    if (!fields) return
    for (const [field, value] of fields) {
      if (field === 'sourceComponentId' || (field === 'componentId' && node.id === instance.id))
        continue
      setInstanceOverride(overrides, instance.id, node.id, field, structuredClone(value))
    }
  }

  const relink = (node: SceneNode) => {
    const sources = new Set<string>()
    let sourceId =
      copiedComponentLayerId(previous, instance.id, node) ??
      copiedComponentLayerId(outer.instanceOverrides, outer.id, node)
    while (sourceId && !sources.has(sourceId) && !graph.isDescendant(sourceId, mainId)) {
      sources.add(sourceId)
      sourceId = graph.getNode(sourceId)?.componentId ?? undefined
    }
    // A cloned instance carries the template's override map, which names template layers.
    for (const id of [...sources].reverse()) keepClaims(node, previous.descendants.get(id))
    keepClaims(node, previous.descendants.get(node.id))
    keepClaims(node, outer.instanceOverrides.descendants.get(node.id))

    if (sourceId && graph.isDescendant(sourceId, mainId)) {
      if (node.type === 'INSTANCE') {
        setInstanceOverride(overrides, instance.id, node.id, 'sourceComponentId', sourceId)
      } else if (node.componentId !== sourceId) {
        graph.updateNode(node.id, { componentId: sourceId })
      }
    }
    for (const child of graph.getChildren(node.id)) relink(child)
  }

  keepClaims(instance, previous.self)
  keepClaims(instance, outer.instanceOverrides.descendants.get(instance.id))
  for (const child of graph.getChildren(instance.id)) relink(child)
  graph.updateNode(instance.id, { componentId: mainId, instanceOverrides: overrides })
  return true
}

export function detachInstance(graph: SceneGraph, instanceId: string): void {
  const instance = graph.getNode(instanceId)
  if (instance?.type !== 'INSTANCE') return

  const detachLayer = (node: SceneNode) => {
    if (node.type === 'INSTANCE' && retainInstance(graph, node, instance)) return
    if (node.type === 'INSTANCE') {
      graph.updateNode(node.id, {
        type: 'FRAME',
        componentId: null,
        instanceOverrides: createInstanceOverrideState()
      })
    } else if (node.componentId !== null) {
      graph.updateNode(node.id, { componentId: null })
    }
    for (const child of graph.getChildren(node.id)) detachLayer(child)
  }

  for (const child of graph.getChildren(instance.id)) detachLayer(child)
  graph.updateNode(instanceId, {
    type: 'FRAME',
    componentId: null,
    instanceOverrides: createInstanceOverrideState()
  })
}
