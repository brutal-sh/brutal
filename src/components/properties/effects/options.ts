import type { Effect, SceneNode } from '@open-pencil/scene-graph'

type EffectOption = { value: Effect['type']; label: string }

function canonicalType(type: Effect['type']) {
  return type === 'FOREGROUND_BLUR' ? 'LAYER_BLUR' : type
}

export function availableEffectOptions(
  options: readonly EffectOption[],
  nodes: readonly SceneNode[],
  index?: number,
  positions?: ReadonlyMap<string, number>
) {
  return options.map((option) => {
    const type = canonicalType(option.value)
    const singlePerLayer = type === 'LAYER_BLUR' || type === 'BACKGROUND_BLUR'
    const disabled =
      singlePerLayer &&
      nodes.some((node) => {
        const ownIndex = positions?.get(node.id) ?? index
        return node.effects.some(
          (effect, position) => position !== ownIndex && canonicalType(effect.type) === type
        )
      })
    return { ...option, disabled }
  })
}
