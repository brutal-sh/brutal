import type { SceneNode } from '@open-pencil/scene-graph'
import { layoutJustification } from '@open-pencil/scene-graph/layout'
import { OPEN_PENCIL_PLUGIN_DATA, readPluginData } from '@open-pencil/scene-graph/plugin-data'

/** Whether distribution replaces the numeric gap instead of treating it as a minimum. */
export function hasDistributedGap(
  node: Pick<SceneNode, 'primaryAxisAlign' | 'pluginData'>
): boolean {
  const alignment = layoutJustification(node)
  return (
    alignment === 'SPACE_AROUND' ||
    (alignment === 'SPACE_BETWEEN' &&
      readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.mainAxisGapMode) !== 'MINIMUM')
  )
}
