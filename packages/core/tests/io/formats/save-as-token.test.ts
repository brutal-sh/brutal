import { expect, test } from 'bun:test'

import { parseFigBuffer } from '@open-pencil/fig'
import { SceneGraph } from '@open-pencil/scene-graph'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'

import { BUILTIN_IO_FORMATS } from '#core/io/formats'
import { exportFigFile, isFigPagePending, parseFigFile } from '#core/io/formats/fig'
import { IORegistry } from '#core/io/registry'

const io = new IORegistry(BUILTIN_IO_FORMATS)
const field = OPEN_PENCIL_PLUGIN_DATA.penFileToken

function token(graph: SceneGraph) {
  return readPluginData(graph.getNode(graph.rootId)?.pluginData ?? [], field)
}

async function reopen(graph: SceneGraph, format: string, fileToken?: string) {
  const { data } = await io.writeDocument(format, graph, { fileToken })
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  return (await io.readDocument({ name: `copy.${format}`, data: bytes })).graph
}

test.each(['fig', 'brut', 'pen'])(
  '%s keeps sibling layers and writes a new token only into the copy',
  async (format) => {
    const graph = new SceneGraph()
    graph.updateNode(graph.rootId, { pluginData: withPluginData([], field, 'original-token') })
    graph.createNode('RECTANGLE', graph.getPages()[0].id, { name: 'Control' })
    const original = await reopen(graph, format)
    const copy = await reopen(original, format, 'new-token')
    expect(token(original)).toBe('original-token')
    expect(token(copy)).toBe('new-token')
    expect(token(await reopen(copy, format))).toBe('new-token')
    expect(copy.getChildren(copy.getPages()[0].id).map((layer) => layer.name)).toEqual(['Control'])
  }
)

test('forks an archive without materializing another page or changing its original records', async () => {
  const design = new SceneGraph()
  const first = design.createNode('RECTANGLE', design.getPages()[0].id, { name: 'Visible' })
  const other = design.addPage('Unopened')
  design.createNode('ELLIPSE', other.id, { name: 'Unopened sibling' })
  const original = Uint8Array.from(await exportFigFile(design)).buffer
  const scene = await parseFigFile(original, { populate: 'first-page' })
  const page = scene.getPages().find((entry) => entry.name === 'Unopened')
  if (!page) throw new Error('Second page missing')
  const records = (data: ArrayBuffer) =>
    parseFigBuffer(data).nodeChanges.filter((entry) => entry.type !== 'DOCUMENT')
  expect(isFigPagePending(scene, page.id)).toBe(true)
  const { data } = await io.writeDocument('fig', scene, { fileToken: 'copy-token' })
  if (typeof data === 'string') throw new Error('Expected binary FIG')
  expect(records(Uint8Array.from(data).buffer)).toEqual(records(original))
  expect(isFigPagePending(scene, page.id)).toBe(true)
  const edited = await parseFigFile(original, { populate: 'first-page' })
  edited.updateNode(first.id, { name: 'Edited before copying' })
  const copy = await reopen(edited, 'fig', 'another-copy')
  expect(copy.getNode(first.id)?.name).toBe('Edited before copying')
  expect(token(copy)).toBe('another-copy')
  expect(isFigPagePending(edited, page.id)).toBe(true)
})
