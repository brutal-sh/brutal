import type { SceneGraph } from '@open-pencil/scene-graph'
import { reconcileVariableBindings, type BindingScope } from '@open-pencil/scene-graph/variables'

import { computeLayout } from '#core/layout'

import { createLayoutRunner } from './mutations'
import { textAutoResizeChanges } from './text-auto-resize'

/**
 * Binding evaluation is derived work, not an additional history entry. The scope names what
 * changed, so only the layers that change can reach are resolved and laid out again.
 */
export function reconcileVariableLayouts(graph: SceneGraph, scope: BindingScope): void {
  const { runLayoutForNode } = createLayoutRunner(() => graph)
  for (const id of reconcileVariableBindings(graph, scope)) {
    const node = graph.getNode(id)
    if (node?.type === 'TEXT' && node.boundVariables.text) {
      const { width, ...size } = textAutoResizeChanges(node, { text: node.text }, graph)
      graph.withLayoutMutations(() => {
        graph.updateNode(id, { ...size, width: node.boundVariables.width ? undefined : width })
      })
    }
    // A deliberate binding change also invalidates a placed instance's saved Hug size.
    computeLayout(graph, id)
    runLayoutForNode(id)
  }
}
