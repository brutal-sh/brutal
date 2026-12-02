import * as v from 'valibot'

import type { Effect } from '@open-pencil/scene-graph'

import type { PenImages } from './images'
import { mapBlendMode } from './paints'
import { penShaderEffectSchema, type PenEffect, type PenNode } from './schema'
import { resolveBoolean, resolveColor, resolveNumber, type VarContext } from './variables'

const DEFAULT_SHADOW_COLOR = { r: 0, g: 0, b: 0, a: 0.25 }

function convertEffect(effect: PenEffect, ctx: VarContext, images?: PenImages): Effect | null {
  const base = {
    visible: resolveBoolean(effect.enabled, ctx),
    color: { ...DEFAULT_SHADOW_COLOR },
    offset: { x: 0, y: 0 },
    spread: 0,
    blendMode: mapBlendMode(effect.blendMode) ?? 'NORMAL'
  } satisfies Partial<Effect>
  if (effect.type === 'blur' || effect.type === 'background_blur') {
    return {
      ...base,
      type: effect.type === 'blur' ? 'LAYER_BLUR' : 'BACKGROUND_BLUR',
      blurRadiusMode: 'PEN',
      radius: resolveNumber(effect.radius, ctx)
    }
  }
  if (v.is(penShaderEffectSchema, effect)) {
    return {
      ...base,
      type: 'SHADER',
      radius: 0,
      shader: {
        url: effect.url,
        source: images?.shader(effect.url) ?? effect.openPenSource ?? '',
        uniforms: structuredClone(effect.uniforms ?? {}),
        error: effect.openPenShaderError
      }
    }
  }
  if (effect.type !== 'shadow') return null
  return {
    ...base,
    type: effect.shadowType === 'inner' ? 'INNER_SHADOW' : 'DROP_SHADOW',
    blurRadiusMode: 'PEN',
    color: effect.color ? resolveColor(effect.color, ctx) : base.color,
    offset: {
      x: resolveNumber(effect.offset?.x, ctx),
      y: resolveNumber(effect.offset?.y, ctx)
    },
    radius: resolveNumber(effect.blur, ctx),
    spread: resolveNumber(effect.spread, ctx)
  }
}

/** A node's effects in document order, including linked shader sources. */
export function convertEffects(
  effect: PenNode['effect'],
  ctx: VarContext,
  images?: PenImages
): Effect[] {
  if (!effect) return []
  const effects = Array.isArray(effect) ? effect : [effect]
  return effects.flatMap((item) => convertEffect(item, ctx, images) ?? [])
}
