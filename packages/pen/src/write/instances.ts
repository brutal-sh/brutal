import { isEqual } from 'es-toolkit'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { noteOfNode, noteBody } from '@open-pencil/scene-graph/generated'
import {
  instanceSourceDefinition,
  isReusableInstance,
  ownsInstanceChildren
} from '@open-pencil/scene-graph/instances'
import {
  bindingOverrideField,
  copiedComponentLayerId,
  getInstanceOverride,
  hasInstanceOverride,
  INSTANCE_SUBTREE_REPLACEMENT
} from '@open-pencil/scene-graph/instances/overrides'
import { OPEN_PENCIL_PLUGIN_DATA, readPluginData } from '@open-pencil/scene-graph/plugin-data'
import { scriptOfNode } from '@open-pencil/scene-graph/scripts'
import { ownsSlotContent, slotPropertyId } from '@open-pencil/scene-graph/slots'

import { fieldsSetBy } from '../fields'
import {
  instanceLayerOrigin,
  instanceLayerSourceId,
  isLocalInstanceReplacement
} from '../instance-source'
import type { PenNode, PenOverride } from '../schema'
import type { PenExportDiagnostic } from './diagnostics'
import { isGeneratedIconDefinition, isPenIconInstance } from './icons'

export type WriteProperties = (
  node: SceneNode,
  path: string,
  topLevel: boolean,
  copy: boolean
) => PenNode
const IDENTITY = new Set(['id', 'type', 'reusable', 'children', 'descendants', 'slot'])
const PLACEMENT = new Set(['x', 'y', 'rotation', 'flipX', 'flipY'])

function nativeFields(key: string, value: unknown): string[] {
  const fields = fieldsSetBy({ [key]: value })
  if (key === 'width' || key === 'height')
    fields.push('primaryAxisSizing', 'counterAxisSizing', 'layoutGrow', 'layoutAlignSelf')
  return fields
}

function isMeasuredTextSize(target: PenNode, key: string, value: unknown): boolean {
  if (target.type !== 'text' || typeof value !== 'number') return false
  if (key === 'width') return target.textGrowth === 'auto'
  return key === 'height' && (target.textGrowth === 'auto' || target.textGrowth === 'fixed-width')
}

/** Preserve explicitly claimed equal values as well as differences, so component edits still propagate. */
function delta(
  target: PenNode,
  source: PenNode,
  claims: ReadonlyMap<string, unknown>,
  root: boolean
): PenOverride {
  const result: PenOverride = {}
  for (const [key, value] of Object.entries(target)) {
    if (IDENTITY.has(key)) continue
    const claimed = nativeFields(key, value).some(
      (field) =>
        claims.has(field) ||
        [...claims.keys()].some((claim) => claim.startsWith(`boundVariables/${field}`))
    )
    // Editing auto-sized text may change the measured box without overriding its dimensions.
    if (!claimed && isMeasuredTextSize(target, key, value)) continue
    if ((root && PLACEMENT.has(key)) || claimed || !isEqual(value, source[key])) result[key] = value
  }
  if (
    target.strokeWidth !== undefined &&
    !target.strokeDash &&
    (source.strokeDash?.length || claims.has('strokes'))
  )
    result.strokeDash = []
  return result
}

export function sourceLayerId(node: SceneNode): string {
  return readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.penLibraryLayerId) ?? node.id
}

/** A derived definition uses its source’s child IDs until it owns a replacement list. */
function childDefinition(graph: SceneGraph, source: SceneNode): SceneNode {
  let definition = source
  const seen = new Set<string>()
  while (
    isReusableInstance(definition) &&
    !ownsInstanceChildren(definition) &&
    !ownsSlotContent(graph, definition) &&
    !seen.has(definition.id)
  ) {
    seen.add(definition.id)
    const parent = instanceSourceDefinition(graph, definition)
    if (!parent) break
    definition = parent
  }
  return definition
}

function isInertTextClaim(node: SceneNode, type: PenNode['type'], field: string): boolean {
  if (type === 'text' || type === 'note') return false
  // Older .brut archives may still carry the claims made before Pen import filtered them.
  return (
    (field === 'text' && node.text === '') ||
    (field === 'textAutoResize' && node.textAutoResize === 'NONE')
  )
}

/** Linked refs retain explicit overrides through nested component instances. */
export function writeInstance(
  graph: SceneGraph,
  instance: SceneNode,
  path: string,
  topLevel: boolean,
  properties: WriteProperties,
  diagnostics: PenExportDiagnostic[],
  write: (node: SceneNode, path: string) => PenNode
): PenNode {
  const add = (node: SceneNode, suffix: string, message: string) =>
    diagnostics.push({ nodeId: node.id, path: `${path}/${suffix}`, message })
  const component = instanceSourceDefinition(graph, instance)
  if (!component) {
    add(instance, 'ref', 'The instance has no available main component.')
    return { id: instance.id, type: 'ref', ref: '' }
  }
  if (isGeneratedIconDefinition(component))
    add(instance, 'ref', 'An edited link to a generated icon source cannot be saved as a Pen ref.')
  const target = properties(instance, path, topLevel, true)
  const source = properties(component, `${path}/component`, false, isReusableInstance(component))
  const ownClaims = claimsFor(instance, undefined, instance, component)
  const own = delta(target, source, ownClaims, true)
  const descendants: Record<string, PenOverride> = {}

  function inspectClaims(
    node: SceneNode,
    values: PenNode,
    claims: ReadonlyMap<string, unknown>,
    at: string
  ) {
    const mapped = new Set(
      Object.entries(values).flatMap(([key, value]) => nativeFields(key, value))
    )
    for (const [field, claim] of claims) {
      if (field === 'sourceComponentId' || field.startsWith('boundVariables/')) continue
      // The native archive groups plain text, runs and paragraphs into one override.
      if (
        node.type === 'TEXT' &&
        claims.has('text') &&
        typeof values.content === 'string' &&
        ((field === 'styleRuns' && node.styleRuns.length === 0) ||
          (field === 'textParagraphs' && node.textParagraphs.length === 0))
      )
        continue
      if (!mapped.has(field) && !(claim === true && isInertTextClaim(node, values.type, field)))
        add(node, at, `Instance override ${field} cannot be preserved by this writer.`)
    }
  }
  inspectClaims(instance, target, ownClaims, 'overrides')
  inspectClearedProperties(instance, target, source, 'overrides')

  function inspectClearedProperties(node: SceneNode, target: PenNode, source: PenNode, at: string) {
    for (const key of ['lineHeight', 'startAngle', 'sweepAngle', 'innerRadius']) {
      if (source[key] !== undefined && target[key] === undefined)
        add(node, at, `Clearing inherited ${key} is not supported by .pen export.`)
    }
  }

  function claimsFor(
    owner: SceneNode,
    sourceOwner: SceneNode | undefined,
    copy: SceneNode,
    original: SceneNode
  ) {
    const parent = copy.parentId ? graph.getNode(copy.parentId) : undefined
    const generatedNoteBody = parent && noteBody(graph, parent)?.id === copy.id
    const inherited =
      noteOfNode(copy) || generatedNoteBody
        ? undefined
        : sourceOwner?.instanceOverrides.descendants.get(original.id)
    const own =
      copy.id === owner.id
        ? owner.instanceOverrides.self
        : owner.instanceOverrides.descendants.get(copy.id)
    const claims = new Map([...(own ?? [])].filter(([field]) => !inherited?.has(field)))
    if (copy.type === 'INSTANCE' && copy.id !== owner.id) {
      for (const [field, value] of copy.instanceOverrides.self) {
        if (noteOfNode(copy) || !original.instanceOverrides.self.has(field))
          claims.set(field, value)
      }
    }
    if (claims.has('boundVariables')) {
      // The editor also records a whole-layer marker alongside exact binding changes.
      const fields = Object.keys({ ...original.boundVariables, ...copy.boundVariables })
      const hasOnlySpecificChanges = fields.every(
        (field) =>
          original.boundVariables[field] === copy.boundVariables[field] ||
          claims.has(bindingOverrideField(field))
      )
      if (hasOnlySpecificChanges) claims.delete('boundVariables')
    }
    const body = noteBody(graph, copy)
    const originalBody = noteBody(graph, original)
    if (body && originalBody) {
      const bodyClaims = claimsFor(
        copy.type === 'INSTANCE' ? copy : owner,
        copy.type === 'INSTANCE' ? original : sourceOwner,
        body,
        originalBody
      )
      if (bodyClaims.has('text')) claims.set('text', body.text)
    }
    return claims
  }

  function copiesSource(owner: SceneNode, copy: SceneNode, original: SceneNode): boolean {
    let sourceId = copiedComponentLayerId(owner.instanceOverrides, owner.id, copy)
    const visited = new Set<string>()
    while (sourceId && !visited.has(sourceId)) {
      if (sourceId === original.id) return true
      visited.add(sourceId)
      const source = graph.getNode(sourceId)
      sourceId = source ? instanceLayerSourceId(graph, source) : undefined
    }
    return false
  }

  function matchChild(
    owner: SceneNode,
    copy: SceneNode,
    original: SceneNode,
    definition: SceneNode
  ) {
    const replaced = hasInstanceOverride(
      owner.instanceOverrides,
      owner.id,
      copy.id,
      INSTANCE_SUBTREE_REPLACEMENT
    )
    if (!copiesSource(owner, copy, original) || (!replaced && copy.type !== original.type)) {
      add(
        copy,
        'children',
        'Instance reordering, replacement or component swaps are not supported.'
      )
      return undefined
    }
    const defined =
      instanceLayerOrigin(graph, original, (layer) => isLocalInstanceReplacement(graph, layer)) ??
      definition
    // A typed ref override records both the new component and its own descendant edits.
    const swapped =
      original.type === 'INSTANCE' &&
      copy.type === 'INSTANCE' &&
      !isPenIconInstance(graph, copy) &&
      copy.componentId !== null &&
      getInstanceOverride(owner.instanceOverrides, owner.id, copy.id, 'componentId') ===
        copy.componentId
    return { defined, typedOverride: replaced || swapped }
  }

  function contentDefinition(original: SceneNode, definition: SceneNode): SceneNode {
    if (!slotPropertyId(definition, graph)) return definition
    return (
      instanceLayerOrigin(graph, original, (layer) => ownsSlotContent(graph, layer)) ?? definition
    )
  }

  function descendantValues(
    copy: SceneNode,
    original: SceneNode,
    owner: SceneNode,
    sourceOwner: SceneNode | undefined,
    key: string
  ) {
    const at = `${path}/descendants/${key}`
    const authored = properties(copy, at, false, true)
    const inherited = properties(original, `${at}/component`, false, true)
    const claimPath = `descendants/${key}`
    inspectClearedProperties(copy, authored, inherited, claimPath)
    const claims = claimsFor(owner, sourceOwner, copy, original)
    const namedGlyph = authored.type === 'icon' && inherited.type === 'icon'
    if (namedGlyph) claims.delete('componentId')
    inspectClaims(copy, authored, claims, claimPath)
    return { override: delta(authored, inherited, claims, false), namedGlyph }
  }

  function children(
    from: SceneNode,
    to: SceneNode,
    definition: SceneNode,
    owner: SceneNode,
    sourceOwner?: SceneNode,
    prefix = ''
  ) {
    if (scriptOfNode(from) || noteOfNode(from)) return
    const originals = graph.getChildren(from.id)
    const copies = graph.getChildren(to.id)
    const definitions = graph.getChildren(definition.id)
    if (originals.length !== copies.length || originals.length !== definitions.length) {
      add(to, 'children', 'Instance child replacements and structural changes are not supported.')
      return
    }
    for (const [index, original] of originals.entries()) {
      const copy = copies[index]
      const matched = matchChild(owner, copy, original, definitions[index])
      if (!matched) continue
      const { defined, typedOverride } = matched
      const key = `${prefix}${sourceLayerId(defined)}`
      const at = `${path}/descendants/${key}`
      if (typedOverride) {
        descendants[key] = write(copy, at)
        continue
      }
      const { override, namedGlyph } = descendantValues(copy, original, owner, sourceOwner, key)
      if (slotPropertyId(defined, graph) && ownsSlotContent(graph, copy)) {
        override.children = graph
          .getChildren(copy.id)
          .map((child, index) => write(child, `${at}/children/${index}`))
        descendants[key] = override
        continue
      }
      if (Object.keys(override).length) descendants[key] = override
      if (namedGlyph) continue
      if (copy.type === 'INSTANCE') {
        const main = instanceSourceDefinition(graph, original)
        if (!main || instanceSourceDefinition(graph, copy)?.id !== main.id) {
          add(
            copy,
            `descendants/${key}`,
            'Nested component swaps are not yet supported by .pen export.'
          )
          continue
        }
        children(
          original,
          copy,
          ownsInstanceChildren(original) || ownsSlotContent(graph, original)
            ? original
            : childDefinition(graph, main),
          copy,
          original,
          `${key}/`
        )
      } else
        children(original, copy, contentDefinition(original, defined), owner, sourceOwner, prefix)
    }
  }
  if (ownsInstanceChildren(instance) || ownsSlotContent(graph, instance)) {
    own.children = graph
      .getChildren(instance.id)
      .map((child, index) => write(child, `${path}/children/${index}`))
  } else children(component, instance, childDefinition(graph, component), instance)
  const result: PenNode = { ...own, id: instance.id, type: 'ref', ref: sourceLayerId(component) }
  if (isReusableInstance(instance)) result.reusable = true
  if (Object.keys(descendants).length) result.descendants = descendants
  return result
}
