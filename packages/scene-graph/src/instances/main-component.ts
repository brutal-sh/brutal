import type { SceneGraph } from '../graph'
import { OPEN_PENCIL_PLUGIN_DATA, readPluginData } from '../plugin-data'
import { withSyncedShaderPaints } from '../shaders/model'
import type { SceneNode } from '../types'
import { paintBindingTarget } from '../variables/fields'
import { overriddenBindingField } from './overrides'

export function isReusableInstance(node: SceneNode | undefined): boolean {
  return (
    node?.type === 'INSTANCE' &&
    readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.reusableInstance) === true
  )
}

/** A linked instance with its own child list, including an explicitly empty one. */
export function ownsInstanceChildren(node: SceneNode): boolean {
  return (
    node.type === 'INSTANCE' &&
    readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.authoredInstanceChildren) === true
  )
}

/** A derived definition is both a live instance of its parent and a source for further instances. */
export function isInstanceDefinition(
  node: SceneNode | undefined
): node is SceneNode & { type: 'COMPONENT' | 'INSTANCE' } {
  return node?.type === 'COMPONENT' || isReusableInstance(node)
}

function resolveDefinition(
  graph: SceneGraph,
  instance: SceneNode,
  allowDerived: boolean
): SceneNode | undefined {
  const seen = new Set<string>()
  let current = instance.componentId ? graph.getNode(instance.componentId) : undefined
  while (current?.type === 'INSTANCE' && current.componentId && !seen.has(current.id)) {
    if (allowDerived && isReusableInstance(current)) return current
    seen.add(current.id)
    current = graph.getNode(current.componentId)
  }
  return current?.type === 'COMPONENT' ? current : undefined
}

/** The ultimate main component shown by an occurrence, including copies nested in another instance. */
export function instanceMainComponent(
  graph: SceneGraph,
  instance: SceneNode
): SceneNode | undefined {
  return resolveDefinition(graph, instance, false)
}

/** The immediate authored definition a nested or derived instance follows. */
export function instanceSourceDefinition(
  graph: SceneGraph,
  instance: SceneNode
): SceneNode | undefined {
  return resolveDefinition(graph, instance, true)
}

/** Root paint claims also protect a nested copy when its enclosing component syncs it. */
export function ownsSelfFillField(target: SceneNode, field: string): boolean {
  const own = target.instanceOverrides.self
  if (field === 'fills' || field === 'fillStyleId') return own.has(field) || own.has('fills')
  // A paint the layer set itself owns its bindings too, bound or not.
  const binding = overriddenBindingField(field)
  return (
    binding !== null &&
    paintBindingTarget(binding)?.list === 'fills' &&
    (own.has(field) || own.has('boundVariables') || own.has('fills'))
  )
}

/** A swapped nested root takes its fill from what it shows, not its template's old component. */
export function sourceWithEffectiveFill(
  graph: SceneGraph,
  source: SceneNode,
  target: SceneNode
): SceneNode {
  if (source.type !== 'INSTANCE' || target.type !== 'INSTANCE') return source
  const original = instanceMainComponent(graph, source)
  const effective = instanceMainComponent(graph, target)
  if (!original || !effective || original.id === effective.id) return source
  const fillBindings = <T>(from: Record<string, T>, to: Record<string, T>): Record<string, T> =>
    Object.fromEntries([
      ...Object.entries(from).filter(([key]) => !key.startsWith('fills/')),
      ...Object.entries(to).filter(([key]) => key.startsWith('fills/'))
    ])
  return {
    ...source,
    fills: effective.fills,
    pluginData: withSyncedShaderPaints(source, effective, { fills: effective.fills }),
    fillStyleId: effective.fillStyleId,
    boundVariables: fillBindings(source.boundVariables, effective.boundVariables),
    variableBindingScales: fillBindings(
      source.variableBindingScales,
      effective.variableBindingScales
    )
  }
}
