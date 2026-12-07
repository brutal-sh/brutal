import type { SceneGraph } from '../graph'
import { OPEN_PENCIL_PLUGIN_DATA, withoutPluginData, withPluginData } from '../plugin-data'
import { ownsSlotContent, slotPropertyId } from '../slots/frames'
import type { SceneNode } from '../types'
import {
  instanceSourceDefinition,
  isReusableInstance,
  ownsInstanceChildren
} from './main-component'
import {
  copiedComponentLayerId,
  createInstanceOverrideState,
  setInstanceOverride
} from './overrides'

function inheritedAuthoredChildren(graph: SceneGraph, instance: SceneNode): boolean {
  const seen = new Set<string>()
  for (let source = instance.componentId; source && !seen.has(source);) {
    seen.add(source)
    const node = graph.getNode(source)
    if (node?.type === 'INSTANCE' && (ownsInstanceChildren(node) || ownsSlotContent(graph, node)))
      return true
    source = node?.componentId ?? null
  }
  return false
}

/** Keep the copied layers, but make their links relative to the surviving instance. */
function retainInstance(graph: SceneGraph, instance: SceneNode, outer: SceneNode): boolean {
  const mainId = instanceSourceDefinition(graph, instance)?.id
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
  const inherited = inheritedAuthoredChildren(graph, instance)
  const rootSlot = inherited ? slotPropertyId(instance, graph) : undefined
  const pluginData =
    inherited && !rootSlot
      ? withPluginData(instance.pluginData, OPEN_PENCIL_PLUGIN_DATA.authoredInstanceChildren, true)
      : instance.pluginData
  graph.updateNode(instance.id, {
    componentId: mainId,
    instanceOverrides: overrides,
    componentPropertyAssignments: rootSlot
      ? { ...instance.componentPropertyAssignments, [rootSlot]: '' }
      : instance.componentPropertyAssignments,
    pluginData
  })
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
        pluginData: withoutPluginData(node.pluginData, [
          OPEN_PENCIL_PLUGIN_DATA.authoredInstanceChildren
        ]),
        instanceOverrides: createInstanceOverrideState()
      })
    } else if (node.componentId !== null) {
      graph.updateNode(node.id, { componentId: null })
    }
    for (const child of graph.getChildren(node.id)) detachLayer(child)
  }

  for (const child of graph.getChildren(instance.id)) detachLayer(child)
  graph.updateNode(instanceId, {
    type: isReusableInstance(instance) ? 'COMPONENT' : 'FRAME',
    componentId: null,
    pluginData: withoutPluginData(instance.pluginData, [
      OPEN_PENCIL_PLUGIN_DATA.authoredInstanceChildren,
      OPEN_PENCIL_PLUGIN_DATA.reusableInstance
    ]),
    instanceOverrides: createInstanceOverrideState()
  })
}
