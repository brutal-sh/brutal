import { ref, watch } from 'vue'

import type { Effect } from '@open-pencil/scene-graph'

import {
  EFFECT_OPTIONS,
  createDefaultEffect,
  createEffectControlActions,
  createEffectEditActions,
  isShadow,
  type EffectTarget
} from '#vue/controls/effects/helpers'
import { useNodeProps } from '#vue/controls/node-props/use'
import { useEditor } from '#vue/editor/context'
import { useRetainedActivity } from '#vue/lifecycle/retention/context'

/**
 * Returns effect-editing helpers for property panels.
 *
 * This composable manages default effect creation, expanded-row state,
 * scrub-preview behavior, and effect type/color updates.
 */
export function useEffectsControls(
  documentBlurRadiusMode: () => Effect['blurRadiusMode'] = () => undefined
) {
  const editor = useEditor()

  const expandedIndex = ref<number | null>(null)
  const { nodes } = useNodeProps()
  const editActions = createEffectEditActions(editor)
  const controlActions = createEffectControlActions(expandedIndex, documentBlurRadiusMode)
  const retained = useRetainedActivity()
  watch(
    [() => editor.state.readOnly, () => editor.state.selectedIds, () => retained?.value],
    () => {
      expandedIndex.value = null
      editActions.cancelEffect()
    },
    { flush: 'sync' }
  )

  return {
    expandedIndex,
    effectOptions: EFFECT_OPTIONS,
    createDefaultEffect: (type?: Effect['type']) => {
      const effect = createDefaultEffect(type)
      if (effect.type === 'SHADER') return effect
      const blurRadiusMode = documentBlurRadiusMode()
      return blurRadiusMode ? { ...effect, blurRadiusMode } : effect
    },
    isShadow,
    /** Previews a change to one effect on every selected layer. */
    scrubEffect: (index: EffectTarget, changes: Partial<Effect>) =>
      editActions.scrubEffect(nodes.value, index, changes),
    /** Applies a change to one effect on every selected layer in one undo step. */
    commitEffect: (index: EffectTarget, changes: Partial<Effect>) =>
      editActions.commitEffect(nodes.value, index, changes),
    finishEffect: editActions.finishEffect,
    cancelEffect: editActions.cancelEffect,
    ...controlActions
  }
}
