import type { Effect, SceneNode } from '@open-pencil/scene-graph'

import { areArrayItemsEqual } from '#vue/controls/node-props/helpers'

interface SharedEffectRow {
  effect: Effect
  positions: ReadonlyMap<string, number>
}

/** Match each shared effect once, pairing identical duplicates from the end of each stack. */
export function sharedEffectRows(nodes: readonly SceneNode[]): SharedEffectRow[] {
  const first = nodes.at(0)
  if (!first) return []
  const remaining = nodes.slice(1).map((node) => ({
    id: node.id,
    effects: node.effects.map((effect, index) => ({ effect, index }))
  }))
  const rows: SharedEffectRow[] = []
  for (let index = first.effects.length - 1; index >= 0; index--) {
    const effect = first.effects[index]
    const matches = remaining.map((node) =>
      node.effects.findLastIndex((candidate) => areArrayItemsEqual(candidate.effect, effect))
    )
    if (matches.includes(-1)) continue
    const positions = new Map([[first.id, index]])
    for (const [nodeIndex, match] of matches.entries()) {
      const node = remaining[nodeIndex]
      positions.set(node.id, node.effects[match].index)
      node.effects.splice(match, 1)
    }
    rows.push({ effect, positions })
  }
  return rows.reverse()
}
