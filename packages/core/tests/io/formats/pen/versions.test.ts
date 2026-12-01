import { expect, test } from 'bun:test'

import { BUILTIN_IO_FORMATS, IORegistry, type ExportTarget } from '@open-pencil/core/io'
import {
  parsePenDocument,
  writePenDocument,
  writePenFile,
  PenExportError,
  PenImportError
} from '@open-pencil/pen'
import { SceneGraph } from '@open-pencil/scene-graph'
import { withScript } from '@open-pencil/scene-graph/scripts'

const io = new IORegistry(BUILTIN_IO_FORMATS)

test('Core emits the current schema across document and export scopes without changing bounded interchange', async () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const shape = graph.createNode('RECTANGLE', page.id, {
    name: 'Current schema',
    width: 64,
    height: 64
  })
  expect(writePenDocument(graph).version).toBe('2.21')
  const document = await io.writeDocument('pen', graph)
  if (typeof document.data !== 'string') throw new Error('Expected UTF-8 .pen output')
  expect(parsePenDocument(document.data).version).toBe('2.22')
  expect(document.data.endsWith('\n')).toBe(true)
  const targets: ExportTarget[] = [
    { scope: 'document' },
    { scope: 'page', pageId: page.id },
    { scope: 'node', nodeId: shape.id },
    { scope: 'selection', nodeIds: [shape.id] }
  ]
  for (const target of targets) {
    const result = await io.exportContent('pen', { graph, target })
    if (typeof result.data !== 'string') throw new Error('Expected UTF-8 .pen output')
    const saved = parsePenDocument(result.data)
    expect(saved.version).toBe('2.22')
    expect(saved.children[0]).toMatchObject({
      id: shape.id,
      type: 'rectangle',
      width: 64,
      height: 64
    })
  }
})

test('Core preserves prior legacy line output until current-schema line conversion is qualified', async () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const frame = graph.createNode('FRAME', page.id, { width: 200, height: 100 })
  graph.createNode('LINE', frame.id, { width: 80, height: 0 })
  const result = await io.writeDocument('pen', graph)
  expect(result.data).toBe(writePenFile(graph))
  if (typeof result.data !== 'string') throw new Error('Expected UTF-8 .pen output')
  expect(parsePenDocument(result.data).version).toBe('2.21')
})

test('current-schema policy does not bypass structured export refusals', async () => {
  const graph = new SceneGraph()
  graph.createNode('TEXT', graph.getPages()[0].id, {
    text: 'Unsupported font feature',
    fontFeatures: [{ tag: 'DLIG', enabled: true }]
  })
  await expect(io.writeDocument('pen', graph)).rejects.toThrow(PenExportError)
})

const pagedSource = [
  {
    type: 'page',
    id: 'cover',
    name: 'Cover',
    children: [{ type: 'rectangle', id: 'shape', name: 'Cover shape', width: 120, height: 84 }]
  },
  { type: 'page', id: 'empty', name: 'Empty' },
  {
    type: 'page',
    id: 'notes',
    name: 'Notes',
    children: [{ type: 'rectangle', id: 'swatch', width: 24, height: 36, fill: '#FF8800' }]
  }
]

test.each([1, 3])(
  'opens and saves a 2.26 document with %i page(s) through the registry',
  async (count) => {
    const pageInput = pagedSource.slice(0, count)
    const source = { version: '2.26', fileToken: 'owned-page-test', children: pageInput }
    const { graph } = await io.readDocument({
      name: 'pages.pen',
      data: new TextEncoder().encode(JSON.stringify(source))
    })
    const identity = pageInput.map(({ id, name }) => [id, name])
    expect(graph.getPages().map(({ id, name }) => [id, name])).toEqual(identity)
    graph.updateNode('shape', { width: 173 })
    const result = await io.writeDocument('pen', graph)
    if (typeof result.data !== 'string') throw new Error('Expected UTF-8 .pen output')
    const saved = parsePenDocument(result.data)
    expect(saved).toMatchObject({ version: '2.26', fileToken: source.fileToken })
    expect(saved.children.map(({ id, name, type }) => [id, name, type])).toEqual(
      pageInput.map(({ id, name, type }) => [id, name, type])
    )
    const { graph: reopened } = await io.readDocument({
      name: 'pages.pen',
      data: new TextEncoder().encode(result.data)
    })
    expect(reopened.getPages().map(({ id, name }) => [id, name])).toEqual(identity)
    expect(reopened.getNode('shape')).toMatchObject({ parentId: 'cover', width: 173, height: 84 })
    if (count === 3) {
      expect(reopened.getChildren('empty')).toEqual([])
      expect(reopened.getNode('swatch')).toMatchObject({ parentId: 'notes', width: 24, height: 36 })
    }
  }
)

test('refuses Pen 2.26 component instances with authored children before opening', async () => {
  const component = {
    id: 'component',
    type: 'frame',
    reusable: true,
    width: 200,
    height: 100,
    children: [{ id: 'default', type: 'text', content: 'Default text' }]
  }
  const ordinaryRef = { id: 'control', type: 'ref', ref: component.id }
  const page = { id: 'cover', type: 'page', name: 'Cover', children: [component, ordinaryRef] }
  const input = (children: unknown[]) => ({
    name: 'component-instances.pen',
    data: new TextEncoder().encode(JSON.stringify({ version: '2.26', children }))
  })
  const { graph } = await io.readDocument(input([page]))
  expect(graph.getNode(ordinaryRef.id)).toMatchObject({
    type: 'INSTANCE',
    componentId: component.id
  })
  expect(graph.getChildren(ordinaryRef.id).map((child) => child.text)).toEqual(['Default text'])

  const customRef = {
    ...ordinaryRef,
    id: 'custom',
    children: [{ id: 'authored', type: 'text', content: 'Authored replacement' }]
  }
  const emptyRef = { ...ordinaryRef, id: 'empty', children: [] }
  try {
    await io.readDocument(input([{ ...page, children: [...page.children, customRef, emptyRef] }]))
    throw new Error('Expected the editor to refuse the authored instance children')
  } catch (error) {
    if (!(error instanceof PenImportError)) throw error
    expect(error.diagnostics).toEqual([
      expect.objectContaining({
        code: 'unsupported-component',
        nodeId: customRef.id,
        path: '/children/0/children/2/children'
      }),
      expect.objectContaining({
        code: 'unsupported-component',
        nodeId: emptyRef.id,
        path: '/children/0/children/3/children'
      })
    ])
  }
})

test('ordinary Script inputs do not trigger the legacy line exception', async () => {
  const graph = new SceneGraph()
  const script = graph.createNode('FRAME', graph.getPages()[0].id)
  graph.updateNode(script.id, {
    pluginData: withScript(script, { uri: 'probe.js', inputs: { type: 'line' } })
  })
  const result = await io.writeDocument('pen', graph)
  if (typeof result.data !== 'string') throw new Error('Expected UTF-8 .pen output')
  const saved = parsePenDocument(result.data)
  expect(saved.version).toBe('2.22')
  expect(saved.children[0]).toMatchObject({ type: 'script', inputs: { type: 'line' } })
})
