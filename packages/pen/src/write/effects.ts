import type { SceneNode } from '@open-pencil/scene-graph'
import { colorToHex8 } from '@open-pencil/scene-graph/color'
import { blurEffectSigma } from '@open-pencil/scene-graph/geometry'

import { penBlendMode } from '../paints'
import type { PenEffect } from '../schema'
import type { PenExportDiagnostic } from './diagnostics'

export function writeEffects(
  node: SceneNode,
  path: string,
  add: (
    node: SceneNode,
    path: string,
    message: string,
    supportedTarget?: PenExportDiagnostic['supportedTarget']
  ) => unknown
): PenEffect[] {
  return node.effects.flatMap<PenEffect>((effect, index) => {
    const at = `${path}/${index}`
    if (effect.type === 'SHADER') {
      if (!effect.shader || (effect.blendMode && effect.blendMode !== 'NORMAL')) {
        add(node, at, 'This shader effect cannot be represented in .pen.')
        return []
      }
      const { url, source, uniforms, error } = effect.shader
      return [
        {
          type: 'shader',
          url,
          uniforms,
          enabled: effect.visible,
          openPenSource: source,
          openPenShaderError: error
        }
      ]
    }
    const shadow = effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW'
    if (effect.spread !== 0)
      add(
        node,
        `${at}/spread`,
        'Spread is not supported by .pen export.',
        shadow ? 'brut' : undefined
      )
    const blendMode = effect.blendMode ? penBlendMode(effect.blendMode) : undefined
    if (effect.blendMode && !blendMode)
      add(node, `${at}/blendMode`, `Effect blend mode ${effect.blendMode} is not supported.`)
    if (effect.showShadowBehindNode === false)
      add(node, `${at}/showShadowBehindNode`, 'Hidden shadows behind nodes are not supported.')
    if (shadow)
      return [
        {
          type: 'shadow',
          shadowType: effect.type === 'INNER_SHADOW' ? 'inner' : 'outer',
          color: colorToHex8(effect.color),
          offset: { ...effect.offset },
          blur: 2 * blurEffectSigma(effect),
          blendMode,
          enabled: effect.visible
        }
      ]
    return [
      {
        type: effect.type === 'BACKGROUND_BLUR' ? 'background_blur' : 'blur',
        radius: 2 * blurEffectSigma(effect),
        blendMode,
        enabled: effect.visible
      }
    ]
  })
}
