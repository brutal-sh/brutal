import { pick } from 'es-toolkit/object'
import { isEqual } from 'es-toolkit/predicate'

import { generateId, type SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import {
  canCreateInstance,
  detachInstance,
  findInstanceAncestor,
  INSTANCE_OVERRIDE_FIELDS,
  instanceSourceDefinition,
  isReusableInstance,
  ownsInstanceChildren,
  populateInstanceChildren,
  recordInstanceOverride,
  swapInstanceComponent
} from '@open-pencil/scene-graph/instances'
import {
  bindingOverrideField,
  cloneInstanceOverrideState,
  INSTANCE_SUBTREE_REPLACEMENT,
  setInstanceOverride
} from '@open-pencil/scene-graph/instances/overrides'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'
import { claimSlotContent, slotPropertyId, slotScope } from '@open-pencil/scene-graph/slots'

import { PenImportError } from './compatibility'
import { fieldsSetBy } from './fields'
import { instanceLayerOrigin, instanceLayerSourceId } from './instance-source'
import { PEN_FONT_SCOPE, type FontScopedPen } from './library-font-scope'
import {
  applyPenProperties,
  createSceneNode,
  isLinkedComponent,
  reusableRefFields,
  type Build
} from './nodes'
import { claimNoteContent, readNote } from './notes'
import type { PenNode, PenOverride } from './schema'

/** Fills an instance read from `.pen`, after the instances inside its component. */
type Populate = (id: string) => void

/** The copy in `root`'s layers made from the pen.dev layer `sourceId`, at any depth. */
function findCopy(graph: SceneGraph, root: SceneNode, sourceId: string): SceneNode | undefined {
  const queue = graph.getChildren(root.id)
  for (const node of queue) {
    const source = instanceLayerOrigin(graph, node, (layer) => layer.id === sourceId)
    if (source && source.id !== node.id) return node
    queue.push(...graph.getChildren(node.id))
  }
  return undefined
}

/**
 * The layer an override's key names: pen.dev IDs separated by `/`, each one inside the copy of the
 * instance the one before it names.
 */
function resolvePath(graph: SceneGraph, instance: SceneNode, path: string): SceneNode | undefined {
  let current: SceneNode | undefined = instance
  for (const id of path.split('/')) {
    current = current ? findCopy(graph, current, id) : undefined
  }
  return current
}

/** Runs `apply` in the merged theme of a layer's ancestors, as the layer was read in. */
export function inAncestorThemes<T>(build: Build, node: SceneNode, apply: () => T): T {
  const chain: Record<string, string>[] = []
  for (let id = node.parentId; id; id = build.graph.getNode(id)?.parentId ?? null) {
    const theme = build.effective.get(id)?.theme
    if (theme) chain.unshift(theme)
  }
  const leave = chain.map((theme) => build.ctx.enterTheme(theme))
  try {
    return apply()
  } finally {
    for (const exit of leave.toReversed()) exit()
  }
}

function replaceLayer(
  build: Build,
  target: SceneNode,
  replacement: PenOverride,
  populate: Populate
): void {
  const { graph } = build
  const parentId = target.parentId
  if (!parentId) return
  if (swapLayer(build, target, replacement, populate)) return
  const index = graph.getNode(parentId)?.childIds.indexOf(target.id) ?? -1
  const pen: PenNode = {
    ...replacement,
    type: replacement.type ?? 'frame',
    id: replacement.id ?? generateId()
  }
  const sourceId = instanceLayerSourceId(graph, target)
  const owner = findInstanceAncestor(graph, parentId)
  const linked =
    owner &&
    graph.closest(
      owner.id,
      (node) =>
        isReusableInstance(node) ||
        (node.type === 'INSTANCE' && isReusableInstance(instanceSourceDefinition(graph, node)))
    )
  inAncestorThemes(build, target, () => {
    graph.deleteNode(target.id)
    const id = createSceneNode(pen, parentId, build)
    if (id && index >= 0) graph.insertChildAt(id, parentId, index)
    if (!id) return
    if (owner && linked && sourceId) {
      const instanceOverrides = cloneInstanceOverrideState(owner.instanceOverrides)
      setInstanceOverride(instanceOverrides, owner.id, id, 'sourceComponentId', sourceId)
      setInstanceOverride(instanceOverrides, owner.id, id, INSTANCE_SUBTREE_REPLACEMENT, true)
      graph.updateNode(owner.id, { instanceOverrides })
    } else build.replaced.add(parentId)
  })
}

/**
 * Swaps a nested instance an override replaces with an instance of another component for that
 * component, as Figma's instance swap does, so the instances holding it stay instances. The
 * replacement's own fields and overrides then apply to the swapped layer. Returns whether it
 * swapped; any other replacement changes the layers of the instance holding it.
 */
function swapLayer(
  build: Build,
  target: SceneNode,
  replacement: PenOverride,
  populate: Populate
): boolean {
  const { graph, effective, instances } = build
  const component =
    typeof replacement.ref === 'string' ? build.components.get(replacement.ref) : undefined
  const inherited = reusableRefFields(component, build.components)
  if (
    target.type !== 'INSTANCE' ||
    replacement.type !== 'ref' ||
    !component ||
    !isLinkedComponent(inherited)
  )
    return false
  populate(component.id)
  for (const nested of instances.keys()) {
    if (graph.isDescendant(nested, component.id)) populate(nested)
  }
  swapInstanceComponent(graph, target.id, component.id)
  if (graph.getNode(target.id)?.componentId !== component.id) return false
  const {
    children: _children,
    reusable: _reusable,
    descendants: _descendants,
    ...fields
  } = inherited
  effective.set(target.id, { ...fields, id: target.id })
  inheritCopyFields(build, target)
  const { ref: _ref, type: _type, id: _id, descendants, ...own } = replacement
  overrideLayer(build, target, own)
  applyDescendants(build, target, descendants, populate)
  return true
}

/**
 * Records as the instance's overrides the fields an override set or changed on a copy, so they
 * survive the instance's next sync and a save, as an edit made in the editor would.
 */
function recordBindingClaims(
  graph: SceneGraph,
  target: SceneNode,
  before: SceneNode['boundVariables'],
  authoredFields: readonly string[]
): void {
  const owner = findInstanceAncestor(graph, target.id)
  if (!owner) return
  const after = target.boundVariables
  const claims = Object.keys({ ...before, ...after }).filter(
    (field) =>
      before[field] !== after[field] ||
      authoredFields.some((name) => field === name || field.startsWith(`${name}/`))
  )
  if (!claims.length) return
  const instanceOverrides = cloneInstanceOverrideState(owner.instanceOverrides)
  for (const field of claims)
    setInstanceOverride(
      instanceOverrides,
      owner.id,
      target.id,
      bindingOverrideField(field),
      after[field] ?? null
    )
  graph.updateNode(owner.id, { instanceOverrides })
}

function recordChangedFields(
  graph: SceneGraph,
  target: SceneNode,
  before: Partial<SceneNode>,
  override: PenOverride
): void {
  const authored = fieldsSetBy(override)
  const changed = INSTANCE_OVERRIDE_FIELDS.filter(
    (field) => field !== 'boundVariables' && !isEqual(before[field], target[field])
  )
  recordBindingClaims(graph, target, before.boundVariables ?? {}, authored)
  recordInstanceOverride(graph, target.id, [...changed, ...authored])
}

/**
 * Records as the instance's own overrides the fields its `ref` sets or makes differ from its
 * component's. A size counts only when the `ref` sets it: otherwise it is the layout's, which
 * follows the component's.
 */
function recordOwnFields(graph: SceneGraph, instance: SceneNode, ref: PenNode): void {
  const component = instance.componentId ? graph.getNode(instance.componentId) : undefined
  if (!component) return
  const authored = fieldsSetBy(ref)
  const changed = INSTANCE_OVERRIDE_FIELDS.filter(
    (field) =>
      field !== 'boundVariables' &&
      (field !== 'width' || 'width' in ref) &&
      (field !== 'height' || 'height' in ref) &&
      !isEqual(instance[field], component[field])
  )
  recordBindingClaims(graph, instance, component.boundVariables, authored)
  recordInstanceOverride(graph, instance.id, [...changed, ...authored])
}

function overrideLayer(
  build: Build,
  target: SceneNode,
  override: FontScopedPen<PenOverride>
): void {
  const { graph, ctx, effective } = build
  const base: FontScopedPen<PenNode> = effective.get(target.id) ?? { type: 'frame', id: target.id }
  const { descendants: _descendants, children, ...fields } = override
  const merged: FontScopedPen<PenNode> = {
    ...base,
    ...fields,
    type: base.type,
    id: base.id,
    [PEN_FONT_SCOPE]:
      fields.fontFamily === undefined
        ? base[PEN_FONT_SCOPE]
        : (fields[PEN_FONT_SCOPE] ?? (base[PEN_FONT_SCOPE] ? '' : undefined))
  }
  const before = structuredClone(pick(target, INSTANCE_OVERRIDE_FIELDS))
  inAncestorThemes(build, target, () => {
    const leave = merged.theme ? ctx.enterTheme(merged.theme) : undefined
    try {
      applyPenProperties(target, merged, build)
      if (merged.type === 'note') {
        if (target.type === 'INSTANCE') readNote(target, merged, build)
        claimNoteContent(target, override, build)
      }
      recordChangedFields(graph, target, before, fields)
      if (children) {
        const scope = slotScope(graph, target.id)
        if (scope.kind === 'slot') claimSlotContent(graph, scope)
        const replaced = target.childIds
        for (const childId of replaced) graph.deleteNode(childId)
        for (const child of children) createSceneNode(child, target.id, build)
        if (scope.kind !== 'slot') build.replaced.add(target.id)
      }
    } finally {
      leave?.()
    }
  })
}

/**
 * Detaches the instances holding a layer whose children an override replaced. An instance keeps
 * its component's layers, overriding their fields but never replacing them, so such an instance
 * becomes a frame that keeps what it shows, as detaching it in Figma does.
 */
function detachReplacingInstances(build: Build): void {
  const { graph } = build
  for (const id of build.replaced) {
    if (graph.closest(id, ownsInstanceChildren))
      throw new PenImportError([
        {
          code: 'unsupported-component',
          path: `/instances/${id}/descendants`,
          nodeId: id,
          message: 'A replacement inside the local child list would detach a linked instance.'
        }
      ])
    for (let node = graph.getNode(id); node;) {
      if (isReusableInstance(node) || isReusableInstance(instanceSourceDefinition(graph, node)))
        throw new PenImportError([
          {
            code: 'unsupported-component',
            path: `/instances/${node.id}/descendants`,
            nodeId: node.id,
            message: 'A replacement would detach a derived component link.'
          }
        ])
      if (node.type === 'INSTANCE') detachInstance(graph, node.id)
      node = node.parentId ? graph.getNode(node.parentId) : undefined
    }
  }
  build.replaced.clear()
}

/** Gives an instance's copies their overrides; a key with a `type` replaces the layer. */
function applyDescendants(
  build: Build,
  instance: SceneNode,
  descendants: PenNode['descendants'],
  populate: Populate
): void {
  const component = instance.componentId ? build.graph.getNode(instance.componentId) : undefined
  const libraryLayer = readPluginData(
    component?.pluginData,
    OPEN_PENCIL_PLUGIN_DATA.penLibraryLayerId
  )
  for (const [path, override] of Object.entries(descendants ?? {})) {
    const target = resolvePath(build.graph, instance, path)
    if (!target) {
      if (
        override.children ||
        libraryLayer ||
        isReusableInstance(instance) ||
        isReusableInstance(component)
      )
        throw new PenImportError([
          {
            code: 'unsupported-slot',
            nodeId: instance.id,
            path: `/instances/${instance.id}/descendants/${path}`,
            message: libraryLayer
              ? 'The linked library no longer has the target of this override.'
              : 'The target of this override does not exist.'
          }
        ])
      continue
    }
    if (override.type) replaceLayer(build, target, override, populate)
    else overrideLayer(build, target, override)
  }
}

/** Gives each copy inside `root` the pen.dev fields and placement of the layer it copies. */
function inheritCopyFields(build: Build, root: SceneNode): void {
  const { graph, effective, placements } = build
  const copies = graph.getChildren(root.id)
  for (const copy of copies) {
    const source = copy.componentId
    const fields = source ? effective.get(source) : undefined
    if (fields) effective.set(copy.id, fields)
    const placement = source ? placements.get(source) : undefined
    if (placement) placements.set(copy.id, placement)
    if (source && build.groupIds.has(source)) build.groupIds.add(copy.id)
    copies.push(...graph.getChildren(copy.id))
  }
}

function populateLocalChildren(build: Build, instance: SceneNode, children: PenNode[]): void {
  build.graph.updateNode(instance.id, {
    pluginData: withPluginData(
      instance.pluginData,
      OPEN_PENCIL_PLUGIN_DATA.authoredInstanceChildren,
      true
    )
  })
  inAncestorThemes(build, instance, () => {
    const theme = build.effective.get(instance.id)?.theme
    const leave = theme ? build.ctx.enterTheme(theme) : undefined
    try {
      for (const child of children) createSceneNode(child, instance.id, build)
    } finally {
      leave?.()
    }
  })
}

/**
 * Fills each instance with copies of its component's layers, then applies its overrides. An
 * instance inside a component is filled first, so the copies made of it carry its layers and
 * overrides; a copy keeps its source's pen.dev fields and placement.
 */
export function populateInstances(build: Build): void {
  const { graph, instances } = build
  const done = new Set<string>()

  function populate(id: string): void {
    if (done.has(id)) return
    done.add(id)
    const instance = graph.getNode(id)
    const ref = instances.get(id)
    if (!instance?.componentId || !ref) return
    const component = graph.getNode(instance.componentId)
    if (!component) return
    if (
      (isReusableInstance(instance) || isReusableInstance(component)) &&
      instance.parentId &&
      !canCreateInstance(graph, component.id, instance.parentId)
    ) {
      throw new PenImportError([
        {
          code: 'unsupported-component',
          path: `/instances/${instance.id}/ref`,
          nodeId: instance.id,
          message: 'This placement would create a component cycle.'
        }
      ])
    }
    populate(component.id)
    for (const nested of instances.keys()) {
      if (graph.isDescendant(nested, component.id)) populate(nested)
    }
    const rootSlot = slotPropertyId(component, graph)
    if (ref.children === undefined || rootSlot)
      populateInstanceChildren(graph, instance.id, component.id)
    const fields = build.effective.get(instance.id)
    if (fields?.type === 'note') {
      readNote(instance, fields, build)
      claimNoteContent(instance, ref, build)
    }
    recordOwnFields(graph, instance, ref)
    inheritCopyFields(build, instance)
    if (ref.children !== undefined) {
      if (rootSlot) overrideLayer(build, instance, { children: ref.children })
      else populateLocalChildren(build, instance, ref.children)
    }
    applyDescendants(build, instance, ref.descendants, populate)
    // Before anything copies this instance, so the copies are of what it became.
    detachReplacingInstances(build)
  }

  // A replacement may hold instances of its own, which join the map as they are read.
  for (const id of instances.keys()) populate(id)
}
