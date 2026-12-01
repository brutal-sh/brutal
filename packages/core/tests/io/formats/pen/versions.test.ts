import { expect, test } from 'bun:test'

import { BUILTIN_IO_FORMATS, IORegistry, type ExportTarget } from '@open-pencil/core/io'
import {
  parsePenDocument,
  writePenDocument,
  writePenFile,
  PenExportError,
  PenImportError,
  type PenNode
} from '@open-pencil/pen'
import { SceneGraph } from '@open-pencil/scene-graph'
import { ownsInstanceChildren, syncInstance } from '@open-pencil/scene-graph/instances'
import { withScript } from '@open-pencil/scene-graph/scripts'
import { slotScope } from '@open-pencil/scene-graph/slots'

import { buildFigmaClipboardHTML } from '#core/clipboard'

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

const component: PenNode = {
  id: 'component',
  type: 'frame',
  reusable: true,
  width: 200,
  height: 100,
  children: [{ id: 'default', type: 'text', content: 'Default text' }]
}
const ordinaryRef: PenNode = { id: 'control', type: 'ref', ref: component.id }
const customRef: PenNode = {
  ...ordinaryRef,
  id: 'custom',
  children: [{ id: 'authored', type: 'text', content: 'Authored replacement' }]
}
const emptyRef: PenNode = { ...ordinaryRef, id: 'empty', children: [] }

function instanceFile(version: string, ...layers: PenNode[]): string {
  const children = version === '2.26' ? [{ id: 'cover', type: 'page', children: layers }] : layers
  return JSON.stringify({ version, children })
}

test.each([
  ['2.26', 'pen'],
  ['2.26', 'brut'],
  ['2.22', 'pen'],
  ['2.22', 'brut']
] as const)(
  'reopens Pen %s authored instance children through normal .%s save',
  async (version, extension) => {
    const name = `component-instances.${extension}`
    const data = instanceFile(version, component, ordinaryRef, customRef, emptyRef)
    const { graph, sourceFormat } = await io.readDocument({
      name,
      data: new TextEncoder().encode(data)
    })
    expect(sourceFormat).toBe(extension)
    expect(graph.getNode('custom')).toMatchObject({ type: 'INSTANCE', componentId: component.id })
    expect(graph.getChildren('custom').map((child) => child.text)).toEqual(['Authored replacement'])
    expect(slotScope(graph, 'custom').kind).toBe('free')

    graph.updateNode('authored', { text: 'Edited locally' })
    graph.updateNode('default', { text: 'Updated component' })
    graph.updateNode(component.id, { opacity: 0.4 })
    for (const id of ['control', 'custom', 'empty']) syncInstance(graph, id)
    expect(graph.getNode('custom')?.opacity).toBe(0.4)
    expect(graph.getChildren('control').map((child) => child.text)).toEqual(['Updated component'])
    expect(graph.getChildren('empty')).toEqual([])

    const saved = await io.writeDocument(extension, graph)
    expect(saved.format).toBe(extension)
    expect(saved.extension).toBe(extension)
    if (typeof saved.data !== 'string') throw new Error('Expected editable JSON output')
    const archive = parsePenDocument(saved.data)
    expect(archive.version).toBe(version)
    const layers = version === '2.26' ? archive.children[0]?.children : archive.children
    expect(layers?.find((layer) => layer.id === 'custom')).toMatchObject({
      type: 'ref',
      ref: component.id,
      children: [{ id: 'authored', content: 'Edited locally' }]
    })
    expect(layers?.find((layer) => layer.id === 'empty')?.children).toEqual([])
    expect(layers?.find((layer) => layer.id === 'control')?.children).toBeUndefined()

    const { graph: reopened } = await io.readDocument({
      name,
      data: new TextEncoder().encode(saved.data)
    })
    const linked = reopened.getNode('custom')
    if (!linked) throw new Error('Expected the authored instance to reopen')
    expect(ownsInstanceChildren(linked)).toBe(true)
    expect(linked.componentId).toBe(component.id)
    expect(reopened.getNode('authored')?.text).toBe('Edited locally')
  }
)

test('reports exports that cannot retain linked instance children and preserves the graph', async () => {
  const { graph } = await io.readDocument({
    name: 'instance.pen',
    data: new TextEncoder().encode(instanceFile('2.26', component, customRef))
  })
  const instance = graph.getNode(customRef.id)
  if (!instance) throw new Error('Expected the authored instance to open')
  const error = 'has its own child list'
  await expect(io.writeDocument('fig', graph)).rejects.toThrow(error)
  await expect(buildFigmaClipboardHTML([instance], graph)).rejects.toThrow(error)
  expect(graph.getNode(customRef.id)?.componentId).toBe(component.id)
  expect(graph.getChildren(customRef.id).map((child) => child.text)).toEqual([
    'Authored replacement'
  ])
})

test('refuses unsupported combinations with authored instance children before opening', async () => {
  const ambiguous = { ...customRef, descendants: { default: { content: 'Ambiguous' } } }
  const missingSource = { ...emptyRef, ref: 'missing' }
  try {
    await io.readDocument({
      name: 'unsupported-instance-children.pen',
      data: new TextEncoder().encode(instanceFile('2.26', component, ambiguous, missingSource))
    })
    throw new Error('Expected the editor to refuse the authored instance children')
  } catch (error) {
    if (!(error instanceof PenImportError)) throw error
    expect(error.diagnostics).toEqual([
      expect.objectContaining({
        code: 'unsupported-component',
        nodeId: customRef.id,
        path: '/children/0/children/1/children'
      }),
      expect.objectContaining({
        code: 'unsupported-component',
        nodeId: emptyRef.id,
        path: '/children/0/children/2/children'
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
