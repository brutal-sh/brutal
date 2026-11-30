import { isEqual } from 'es-toolkit'
import type { Ref } from 'vue'

import { getNodeEditCapability, type Editor } from '@open-pencil/core'
import type { Effect, SceneNode } from '@open-pencil/scene-graph'
import type { Color } from '@open-pencil/scene-graph/primitives'

import { useNodePreview } from '#vue/controls/node-preview/use'
import { useI18n } from '#vue/i18n/useI18n.js'

type EffectType = Effect['type']

const { panels } = useI18n()

const EFFECT_LABELS: Record<string, string> = {
  DROP_SHADOW: panels.value.dropShadow,
  INNER_SHADOW: panels.value.innerShadow,
  LAYER_BLUR: panels.value.layerBlur,
  BACKGROUND_BLUR: panels.value.backgroundBlur,
  FOREGROUND_BLUR: panels.value.foregroundBlur,
  SHADER: panels.value.shader
}

export const EFFECT_TYPES = Object.keys(EFFECT_LABELS) as EffectType[]
export const EFFECT_OPTIONS = EFFECT_TYPES.map((t) => ({
  value: t,
  label: EFFECT_LABELS[t]
}))

export function isShadow(type: string) {
  return type === 'DROP_SHADOW' || type === 'INNER_SHADOW'
}

export function createDefaultEffect(type: EffectType = 'DROP_SHADOW'): Effect {
  return {
    type,
    ...(type === 'SHADER' && { shader: { url: '', source: '', uniforms: {} } }),
    color: { r: 0, g: 0, b: 0, a: 0.25 },
    offset: { x: 0, y: isShadow(type) ? 4 : 0 },
    radius: type === 'SHADER' ? 0 : 4,
    spread: 0,
    visible: true
  }
}

export type EffectTarget = number | ReadonlyMap<string, number>

function targetPositions(nodes: readonly SceneNode[], target: EffectTarget) {
  const positions = new Map<string, number>()
  for (const node of nodes) {
    const index = typeof target === 'number' ? target : target.get(node.id)
    if (index !== undefined && node.effects[index]) positions.set(node.id, index)
  }
  return positions
}

/** Pin shared effect positions while the editor owns an uncommitted preview. */
export function createEffectEditActions(editor: Editor) {
  const preview = useNodePreview(editor)
  let positions: ReadonlyMap<string, number> | undefined

  function apply(targets: ReadonlyMap<string, number>, changes: Partial<Effect>) {
    const changesEffect = [...targets].some(([id, index]) => {
      const current = editor.getNode(id)?.effects[index]
      return current && !isEqual(current, { ...current, ...changes })
    })
    if (!changesEffect) return
    preview.update(
      [...targets.keys()],
      (id) => {
        const index = targets.get(id)
        const effects = editor.getNode(id)?.effects
        if (index === undefined || !effects?.[index]) return {}
        return {
          effects: effects.map((effect, at) => (at === index ? { ...effect, ...changes } : effect))
        }
      },
      'Change effect'
    )
  }

  function scrubEffect(
    nodes: readonly SceneNode[],
    target: EffectTarget,
    changes: Partial<Effect>
  ) {
    if (!nodes.length || editor.state.readOnly) return
    for (const node of nodes) {
      if (!getNodeEditCapability(editor.graph, node.id).editable) {
        cancelEffect()
        return
      }
    }
    positions ??= targetPositions(nodes, target)
    apply(positions, changes)
  }

  function finishEffect() {
    positions = undefined
    preview.commit()
  }

  function cancelEffect() {
    positions = undefined
    preview.cancel()
  }

  function commitEffect(
    nodes: readonly SceneNode[],
    target: EffectTarget,
    changes: Partial<Effect>
  ) {
    scrubEffect(nodes, target, changes)
    finishEffect()
  }

  return { scrubEffect, commitEffect, finishEffect, cancelEffect }
}

export function createEffectControlActions(
  expandedIndex: Ref<number | null>,
  documentBlurRadiusMode: () => Effect['blurRadiusMode']
) {
  function updateType(
    patch: (index: number, changes: Partial<Effect>) => void,
    node: SceneNode | null,
    index: number,
    type: EffectType,
    current = node?.effects.at(index)
  ) {
    if (!current || current.type === type) return
    const blurRadiusMode =
      type !== 'SHADER' ? (current.blurRadiusMode ?? documentBlurRadiusMode()) : undefined
    if (type === 'SHADER' || current.type === 'SHADER') {
      const effect = createDefaultEffect(type)
      patch(index, {
        ...effect,
        shader: effect.shader,
        visible: current.visible,
        blendMode: undefined,
        blurRadiusMode
      })
      return
    }
    const changes: Partial<Effect> = { type, blurRadiusMode }
    if (!isShadow(type)) {
      changes.offset = { x: 0, y: 0 }
      changes.spread = 0
    } else if (!isShadow(current.type)) {
      changes.offset = { x: 0, y: 4 }
      changes.spread = 0
    }
    patch(index, changes)
  }

  function updateColor(
    patch: (index: number, changes: Partial<Effect>) => void,
    index: number,
    color: Color
  ) {
    patch(index, { color })
  }

  function adjustExpandedAfterRemove(index: number) {
    if (expandedIndex.value === index) expandedIndex.value = null
    else if (expandedIndex.value !== null && expandedIndex.value > index) expandedIndex.value--
  }

  function handleRemove(removeFn: (index: number) => void, index: number) {
    removeFn(index)
    adjustExpandedAfterRemove(index)
  }

  function toggleExpand(index: number) {
    expandedIndex.value = expandedIndex.value === index ? null : index
  }

  return { updateType, updateColor, handleRemove, adjustExpandedAfterRemove, toggleExpand }
}
