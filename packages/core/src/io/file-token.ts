import { requiresPenInstanceEncoding } from '@open-pencil/fig/node-change'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { OPEN_PENCIL_PLUGIN_DATA, withPluginData } from '@open-pencil/scene-graph/plugin-data'

import { exportFigFile, parseFigFile } from '#core/io/formats/fig'
import { cloneSceneGraphForFigExport } from '#core/kiwi/fig/parse/transfer'
import { releaseFigPopulationWorker } from '#core/kiwi/fig/population/client'
import { figArchive } from '#core/kiwi/fig/session/archive/access'
import { populateReaderExport } from '#core/kiwi/fig/session/document-state'

function copyNeedsArchive(graph: SceneGraph, format: string): boolean {
  if (format === 'pen' || !figArchive(graph)) return false
  if (format === 'brut')
    for (const node of graph.nodes.values()) if (requiresPenInstanceEncoding(node)) return false
  return true
}

async function detachedGraph(source: SceneGraph, format: string): Promise<SceneGraph> {
  if (copyNeedsArchive(source, format)) {
    const bytes = await exportFigFile(source, { preserveUnsetPageBackgrounds: true })
    return parseFigFile(new Uint8Array(bytes).buffer, { populate: 'first-page' })
  }
  const graph = cloneSceneGraphForFigExport(source)
  populateReaderExport(source, graph)
  return graph
}

/** Write the copy with its own token. The live document only adopts it after disk publication. */
export async function writeWithFileToken<T>(
  source: SceneGraph,
  format: string,
  token: string,
  write: (graph: SceneGraph) => Promise<T>
): Promise<T> {
  const graph = await detachedGraph(source, format)
  try {
    const root = graph.getNode(graph.rootId)
    if (!root) throw new Error('The document has no root.')
    graph.updateNode(root.id, {
      pluginData: withPluginData(root.pluginData, OPEN_PENCIL_PLUGIN_DATA.penFileToken, token)
    })
    return await write(graph)
  } finally {
    releaseFigPopulationWorker(graph)
  }
}
