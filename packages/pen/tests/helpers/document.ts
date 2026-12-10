import { parsePenFile, type PenDocument, type PenNode, type PenReadOptions } from '@open-pencil/pen'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'

/** Reads a document holding `children`, as pen.dev 2.21 writes it. */
export function parseDocument(
  children: PenNode[],
  fields: Partial<PenDocument> = {},
  options: PenReadOptions = {}
) {
  return parsePenFile(JSON.stringify({ version: '2.21', ...fields, children }), options)
}

export function ordinary(type: SceneNode['type'] = 'RECTANGLE') {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const node = graph.createNode(type, page.id)
  return { graph, node }
}
