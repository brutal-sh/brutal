import { computed } from 'vue'

import { getNodeEditCapability } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'

import { isNodeArrayMixed } from '#vue/controls/node-props/helpers'
import { useNodeProps } from '#vue/controls/node-props/use'
import { useUndoBatch } from '#vue/controls/undo-batch/use'
import { useEditor } from '#vue/editor/context'
import type {
  PropertyListActions,
  PropertyListItemFor,
  PropertyListKey,
  PropertyListPatchFor
} from '#vue/primitives/PropertyList/types.ts'

import { sharedEffectRows } from './effects'

function moveItem<T>(items: T[], fromIndex: number, toIndex: number): T[] {
  if (fromIndex === toIndex || fromIndex < 0 || fromIndex >= items.length) return items
  const next = [...items]
  const moved = next.splice(fromIndex, 1)[0]
  if (moved === undefined) return items
  next.splice(Math.max(0, Math.min(toIndex, next.length)), 0, moved)
  return next
}

export function useEditorPropertyList<K extends PropertyListKey>(
  propKey: K,
  { sharedEffects = false }: { sharedEffects?: boolean } = {}
) {
  const editor = useEditor()
  const { nodes: selectedNodes, activeNode } = useNodeProps()
  const batch = useUndoBatch(editor.undo, editor.beginInteractiveEdit)
  const selectedNodeIds = computed(() => selectedNodes.value.map((node) => node.id))
  const isMulti = computed(() => selectedNodes.value.length > 1)
  const active = computed(() => selectedNodes.value.length > 0)
  const disabled = computed(
    () =>
      sharedEffects &&
      propKey === 'effects' &&
      (editor.state.readOnly ||
        selectedNodes.value.some((node) => !getNodeEditCapability(editor.graph, node.id).editable))
  )
  // Figma leaves layers without strokes out when it compares strokes, so a stroke on some of the
  // selection shows as theirs; fills and effects still differ when a layer has none.
  const shownNodes = computed(() => {
    if (propKey !== 'strokes') return selectedNodes.value
    const stroked = selectedNodes.value.filter((node) => node.strokes.length > 0)
    return stroked.length > 0 ? stroked : selectedNodes.value
  })
  const isMixed = computed(() => isNodeArrayMixed(shownNodes.value, propKey))
  const mixedEffectRows = computed(() =>
    sharedEffects && propKey === 'effects' && isMixed.value
      ? sharedEffectRows(selectedNodes.value)
      : null
  )
  const items = computed<PropertyListItemFor<K>[]>(() => {
    if (isMixed.value) {
      return (mixedEffectRows.value?.map((row) => row.effect) ?? []) as PropertyListItemFor<K>[]
    }
    const shown = shownNodes.value.at(0)
    return (shown?.[propKey] ?? []) as PropertyListItemFor<K>[]
  })

  function targetNodes(): SceneNode[] {
    if (disabled.value) return []
    if (isMulti.value) return selectedNodes.value
    return activeNode.value ? [activeNode.value] : []
  }

  function effectPositions(index: number) {
    return mixedEffectRows.value?.[index]?.positions
  }

  function itemTargets(index: number) {
    const positions = effectPositions(index)
    if (mixedEffectRows.value && !positions) return []
    return targetNodes().flatMap((node) => {
      const position = positions ? positions.get(node.id) : index
      return position === undefined ? [] : [{ node, position }]
    })
  }

  /** A layer without strokes takes the shown ones when they are edited, as in Figma. */
  function propArray(node: SceneNode): PropertyListItemFor<K>[] {
    const own = node[propKey] as PropertyListItemFor<K>[]
    return own.length === 0 && !isMixed.value ? items.value : own
  }

  function updateArray(node: SceneNode, value: PropertyListItemFor<K>[], label: string) {
    editor.updateNodeWithUndo(node.id, { [propKey]: value }, label)
  }

  function add(item: PropertyListItemFor<K>) {
    batch.flush()
    const nodes = targetNodes()
    const replace = isMulti.value && !(propKey === 'effects' && sharedEffects)
    const label = replace ? `Set ${propKey}` : `Add ${propKey}`
    const apply = () => {
      for (const node of nodes) {
        const nextItem = structuredClone(item)
        const next = replace ? [nextItem] : [...propArray(node), nextItem]
        updateArray(node, next, label)
      }
    }
    if (nodes.length > 1) editor.undo.runBatch(label, apply)
    else apply()
  }

  function remove(index: number) {
    batch.flush()
    const targets = itemTargets(index)
    const label = `Remove ${propKey}`
    const apply = () => {
      for (const { node, position } of targets) {
        updateArray(
          node,
          propArray(node).filter((_, itemIndex) => itemIndex !== position),
          label
        )
      }
    }
    if (targets.length > 1) editor.undo.runBatch(label, apply)
    else apply()
  }

  function update(index: number, item: PropertyListItemFor<K>) {
    const targets = itemTargets(index)
    if (targets.length === 0) return
    batch.ensure(
      `update:${propKey}:${index}:${targets.map(({ node }) => node.id).join(',')}`,
      `Change ${propKey}`
    )
    for (const { node, position } of targets) {
      const next = [...propArray(node)]
      next[position] = structuredClone(item)
      updateArray(node, next, `Change ${propKey}`)
    }
  }

  function patch(index: number, changes: PropertyListPatchFor<K>) {
    const targets = itemTargets(index)
    if (targets.length === 0) return
    batch.ensure(
      `patch:${propKey}:${index}:${targets.map(({ node }) => node.id).join(',')}`,
      `Change ${propKey}`
    )
    for (const { node, position } of targets) {
      const current = propArray(node)[position]
      if (!current) continue
      const next = [...propArray(node)]
      next[position] = { ...current, ...structuredClone(changes) }
      updateArray(node, next, `Change ${propKey}`)
    }
  }

  function toggleVisibility(index: number) {
    batch.flush()
    const targets = itemTargets(index)
    if (targets.length === 0) return
    const apply = () => {
      for (const { node, position } of targets) {
        const liveNode = editor.getNode(node.id)
        if (!liveNode) continue
        const current = propArray(liveNode)[position]
        if (!current) continue
        const next = [...propArray(liveNode)]
        next[position] = { ...current, visible: !current.visible }
        updateArray(liveNode, next, `Toggle ${propKey} visibility`)
      }
    }
    if (targets.length > 1) editor.undo.runBatch(`Toggle ${propKey} visibility`, apply)
    else apply()
  }

  function reorder(fromIndex: number, toIndex: number) {
    batch.flush()
    const nodes = targetNodes()
    if (nodes.length === 0 || fromIndex === toIndex) return
    const rows = mixedEffectRows.value
    if (rows && (!rows[fromIndex] || !rows[toIndex])) return
    const label = `Reorder ${propKey}`
    const apply = () => {
      for (const node of nodes) {
        const own = propArray(node)
        if (rows === null) {
          updateArray(node, moveItem(own, fromIndex, toIndex), label)
          continue
        }
        const positions = rows.map((row) => row.positions.get(node.id))
        if (!positions.every((position) => position !== undefined)) continue
        const next = [...own]
        const ordered = moveItem(
          positions.map((position) => own[position]),
          fromIndex,
          toIndex
        )
        positions.sort((left, right) => left - right)
        for (const [index, position] of positions.entries()) next[position] = ordered[index]
        updateArray(node, next, label)
      }
    }
    if (nodes.length > 1) editor.undo.runBatch(label, apply)
    else apply()
  }

  const actions: PropertyListActions<K> = {
    add,
    remove,
    update,
    patch,
    toggleVisibility,
    reorder
  }

  return {
    items,
    isMixed,
    isMulti,
    active,
    disabled,
    activeNode,
    selectedNodes,
    selectedNodeIds,
    effectPositions,
    flush: batch.flush,
    actions
  }
}
