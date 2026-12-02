import { expect, test } from 'bun:test'
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expectDefined, getNodeOrThrow } from '#core-tests/helpers/assert'

import { BUILTIN_IO_FORMATS, IORegistry, preparePenSnapshot } from '@open-pencil/core/io'
import { parsePenDocument, type PenNode } from '@open-pencil/pen'
import { instanceMainComponent } from '@open-pencil/scene-graph/instances'

const io = new IORegistry(BUILTIN_IO_FORMATS)
const consumer = {
  version: '2.22',
  imports: { first: 'first.lib.pen', second: 'second.lib.pen' },
  children: [
    { id: 'one', type: 'ref', ref: 'first:button', descendants: { 'first:face': { width: 30 } } },
    { id: 'two', type: 'ref', ref: 'second:button' }
  ]
}

function library(name: string, width: number, height: number) {
  return {
    version: '2.22',
    children: [
      {
        id: 'button',
        type: 'frame',
        name,
        width: 200,
        height: 80,
        layout: 'none',
        reusable: true,
        children: [{ id: 'face', type: 'rectangle', width, height, fill: '#345678' }]
      }
    ]
  }
}

const bytes = (value: object) => new TextEncoder().encode(JSON.stringify(value))
const open = async (folder: string) => {
  const entry = Bun.file(join(folder, 'consumer.pen'))
  return io.readDocument({
    name: 'consumer.pen',
    data: new Uint8Array(await entry.arrayBuffer()),
    readAsset: async (path) => {
      const asset = Bun.file(join(folder, path))
      return (await asset.exists()) ? new Uint8Array(await asset.arrayBuffer()) : null
    }
  })
}

test('reads two relative Pen libraries and preserves source IDs and overrides through save and relocation', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'brutal-linked-pen-'))
  const moved = folder + '-moved'
  try {
    await Promise.all([
      writeFile(join(folder, 'consumer.pen'), bytes(consumer)),
      writeFile(join(folder, 'first.lib.pen'), bytes(library('First', 20, 18))),
      writeFile(join(folder, 'second.lib.pen'), bytes(library('Second', 45, 22)))
    ])
    const { graph } = await open(folder)
    const one = getNodeOrThrow(graph, 'one')
    const two = getNodeOrThrow(graph, 'two')
    expect(one).toMatchObject({ type: 'INSTANCE', componentId: 'first:button' })
    expect(two).toMatchObject({ type: 'INSTANCE', componentId: 'second:button' })
    expect(graph.getPages()).toHaveLength(1)
    expect(graph.getChildren(one.id)[0]).toMatchObject({ width: 30, height: 18 })
    expect(graph.getChildren(two.id)[0]).toMatchObject({ width: 45, height: 22 })
    graph.updateNode(one.id, { x: 35 })
    const saved = await io.writeDocument('pen', graph)
    const source =
      typeof saved.data === 'string' ? saved.data : new TextDecoder().decode(saved.data)
    const document = parsePenDocument(source)
    expect(document.imports).toEqual(consumer.imports)
    expect(document.children).toHaveLength(2)
    expect(document.children[0]).toMatchObject({
      ref: 'first:button',
      x: 35,
      descendants: { 'first:face': { width: 30 } }
    })
    await writeFile(join(folder, 'consumer.pen'), source)
    await rename(folder, moved)
    await writeFile(join(moved, 'first.lib.pen'), bytes(library('First', 70, 28)))
    const { graph: reopened } = await open(moved)
    expect(getNodeOrThrow(reopened, 'one')).toMatchObject({ x: 35, componentId: 'first:button' })
    expect(expectDefined(reopened.getChildren('one')[0])).toMatchObject({ width: 30, height: 28 })
    expect(expectDefined(reopened.getChildren('two')[0])).toMatchObject({ width: 45, height: 22 })
  } finally {
    await Promise.all([
      rm(folder, { recursive: true, force: true }),
      rm(moved, { recursive: true, force: true })
    ])
  }
})

test('native save preserves the imported component and its Pen reference', async () => {
  const first = library('First', 20, 18)
  const source = first.children[0]
  const firstWithText = {
    ...first,
    children: [
      {
        ...source,
        children: [
          ...source.children,
          { id: 'title', type: 'text', content: 'Source title', fontSize: 16, fill: '#222222' }
        ]
      }
    ]
  }
  const edited = {
    ...consumer,
    children: consumer.children.map((node) =>
      node.id === 'one'
        ? {
            ...node,
            descendants: { ...node.descendants, 'first:title': { content: 'Edited title' } }
          }
        : node
    )
  }
  const sources = new Map([
    ['first.lib.pen', bytes(firstWithText)],
    ['second.lib.pen', bytes(library('Second', 45, 22))]
  ])
  const { graph } = await io.readDocument({
    name: 'consumer.pen',
    data: bytes(edited),
    readAsset: async (path) => sources.get(path) ?? null
  })
  const saved = await io.writeDocument('brut', graph, { renderThumbnail: false })
  const data = typeof saved.data === 'string' ? new TextEncoder().encode(saved.data) : saved.data
  const { graph: reopened } = await io.readDocument({ name: 'consumer.brut', data })
  expect(reopened.getPages()).toHaveLength(1)
  const page = expectDefined(reopened.getPages()[0])
  const instance = expectDefined(reopened.getChildren(page.id)[0])
  expect(instance.type).toBe('INSTANCE')
  expect(reopened.getChildren(instance.id)[0]).toMatchObject({ width: 30, height: 18 })
  const pen = await io.writeDocument('pen', reopened)
  const exported = parsePenDocument(
    typeof pen.data === 'string' ? pen.data : new TextDecoder().decode(pen.data)
  )
  expect(exported.imports).toEqual(consumer.imports)
  expect(exported.children[0].descendants).toMatchObject({
    'first:face': { width: 30 },
    'first:title': { content: 'Edited title' }
  })
  expect(exported.children[0].descendants?.['first:title']).not.toHaveProperty('width')
  expect(exported.children.map((node) => node.ref)).toEqual(['first:button', 'second:button'])
})

test('reports the missing relative library without materializing the consumer', async () => {
  await expect(
    io.readDocument({
      name: 'consumer.pen',
      data: bytes(consumer),
      readAsset: async () => null
    })
  ).rejects.toThrow('first.lib.pen')
})

test('edits to an open canvas preserve an unavailable library reference through save and reconnect', async () => {
  const source = {
    ...consumer,
    children: [
      ...consumer.children,
      { id: 'local', type: 'rectangle', width: 100, height: 60, fill: '#4539ff' }
    ]
  }
  const sources = new Map([['second.lib.pen', bytes(library('Second', 45, 22))]])
  const readAsset = async (path: string) => sources.get(path) ?? null
  const { graph } = await io.readDocument({
    name: 'consumer.pen',
    data: bytes(source),
    readAsset,
    preserveMissingPenLibraries: true
  })
  expect(getNodeOrThrow(graph, 'one')).toMatchObject({ type: 'FRAME', locked: true })
  expect(getNodeOrThrow(graph, 'two')).toMatchObject({
    type: 'INSTANCE',
    componentId: 'second:button'
  })
  graph.updateNode('local', { width: 124 })

  const saved = await io.writeDocument('pen', graph)
  const data = typeof saved.data === 'string' ? new TextEncoder().encode(saved.data) : saved.data
  const savedDesign = parsePenDocument(new TextDecoder().decode(data))
  expect(savedDesign.imports).toEqual(source.imports)
  expect(savedDesign.children[0]).toEqual(source.children[0])
  expect(savedDesign.children[2]).toMatchObject({ id: 'local', width: 124 })

  sources.set('relocated/first.lib.pen', bytes(library('First', 70, 28)))
  const { graph: restored } = await io.readDocument({
    name: 'consumer.pen',
    data,
    readAsset,
    locatePenLibrary: async () => 'relocated/first.lib.pen'
  })
  expect(getNodeOrThrow(restored, 'one')).toMatchObject({
    type: 'INSTANCE',
    componentId: 'first:button'
  })
  expect(restored.getChildren('one')[0]).toMatchObject({ width: 30, height: 28 })
  expect(getNodeOrThrow(restored, 'local').width).toBe(124)
})

test('unavailable library values and local aliases survive an unrelated edit and reconnect', async () => {
  const direct = { id: 'direct', type: 'rectangle', width: '$first:size', height: 45 }
  const dependent = { id: 'dependent', type: 'rectangle', width: '$alias-b', height: 60 }
  const variables = {
    'alias-a': { type: 'number', value: '$first:size' },
    'alias-b': { type: 'number', value: '$alias-a' }
  }
  const source = {
    ...consumer,
    variables,
    children: [
      ...consumer.children,
      direct,
      dependent,
      { id: 'local', type: 'rectangle', width: 100, height: 60 },
      { id: 'literal', type: 'text', content: '$first:size' }
    ]
  }
  const sources = new Map([['second.lib.pen', bytes(library('Second', 45, 22))]])
  const readAsset = async (path: string) => sources.get(path) ?? null
  const { graph } = await io.readDocument({
    name: 'consumer.pen',
    data: bytes(source),
    readAsset,
    preserveMissingPenLibraries: true
  })
  expect(getNodeOrThrow(graph, 'direct')).toMatchObject({ type: 'FRAME', locked: true })
  expect(getNodeOrThrow(graph, 'dependent')).toMatchObject({ type: 'FRAME', locked: true })
  expect(getNodeOrThrow(graph, 'literal')).toMatchObject({ type: 'TEXT', text: '$first:size' })
  graph.updateNode('local', { width: 124 })

  const saved = await io.writeDocument('pen', graph)
  const data = typeof saved.data === 'string' ? new TextEncoder().encode(saved.data) : saved.data
  const savedDesign = parsePenDocument(new TextDecoder().decode(data))
  expect(savedDesign.imports).toEqual(source.imports)
  expect(savedDesign.variables).toEqual(variables)
  expect(savedDesign.children.slice(2, 4)).toEqual([direct, dependent])
  expect(savedDesign.children[4]).toMatchObject({ id: 'local', width: 124 })

  const found = { ...library('First', 70, 28), variables: { size: { type: 'number', value: 88 } } }
  sources.set('relocated/first.lib.pen', bytes(found))
  const { graph: restored } = await io.readDocument({
    name: 'consumer.pen',
    data,
    readAsset,
    locatePenLibrary: async () => 'relocated/first.lib.pen'
  })
  expect(getNodeOrThrow(restored, 'direct')).toMatchObject({
    type: 'RECTANGLE',
    width: 88,
    locked: false
  })
  expect(getNodeOrThrow(restored, 'dependent')).toMatchObject({
    type: 'RECTANGLE',
    width: 88,
    locked: false
  })
  expect(getNodeOrThrow(restored, 'local').width).toBe(124)
})

test('a missing library value preserves reusable definitions, dependent instances and slots through Save', async () => {
  const held: PenNode[] = [
    {
      id: 'definition',
      type: 'frame',
      reusable: true,
      width: 160,
      height: 80,
      layout: 'none',
      children: [{ id: 'marker', type: 'rectangle', width: '$first:size', height: 45 }]
    },
    {
      id: 'wrapper',
      type: 'frame',
      reusable: true,
      width: 180,
      height: 100,
      layout: 'none',
      children: [{ id: 'nested', type: 'ref', ref: 'definition' }]
    },
    { id: 'direct', type: 'ref', ref: 'definition', descendants: { marker: { height: 52 } } },
    {
      id: 'indirect',
      type: 'ref',
      ref: 'wrapper',
      descendants: { 'nested/marker': { height: 59 } }
    },
    {
      id: 'holder',
      type: 'frame',
      reusable: true,
      layout: 'none',
      children: [{ id: 'slot', type: 'frame', slot: ['definition'] }]
    }
  ]
  const source = {
    ...consumer,
    children: [...held, { id: 'local', type: 'rectangle', width: 100, height: 60 }]
  }
  const sources = new Map([['second.lib.pen', bytes(library('Second', 45, 22))]])
  const readAsset = async (path: string) => sources.get(path) ?? null
  const { graph } = await io.readDocument({
    name: 'consumer.pen',
    data: bytes(source),
    readAsset,
    preserveMissingPenLibraries: true
  })
  expect(held.map(({ id }) => getNodeOrThrow(graph, id).locked)).toEqual(held.map(() => true))
  graph.updateNode('local', { width: 128 })
  const written = await io.writeDocument('pen', graph)
  const data =
    typeof written.data === 'string' ? new TextEncoder().encode(written.data) : written.data
  const saved = parsePenDocument(new TextDecoder().decode(data))
  expect(saved.imports).toEqual(source.imports)
  expect(saved.children.slice(0, held.length)).toEqual(held)
  expect(saved.children[held.length]).toMatchObject({ id: 'local', width: 128 })

  const found = { ...library('First', 70, 28), variables: { size: { type: 'number', value: 88 } } }
  sources.set('relocated/first.lib.pen', bytes(found))
  const { graph: restored } = await io.readDocument({
    name: 'consumer.pen',
    data,
    readAsset,
    locatePenLibrary: async () => 'relocated/first.lib.pen'
  })
  expect(getNodeOrThrow(restored, 'definition').type).toBe('COMPONENT')
  expect(restored.getChildren('direct')[0]).toMatchObject({ width: 88, height: 52 })
  const nested = expectDefined(restored.getChildren('indirect')[0])
  expect(nested.type).toBe('INSTANCE')
  expect(instanceMainComponent(restored, nested)?.id).toBe('definition')
  expect(restored.getChildren(nested.id)[0]).toMatchObject({ width: 88, height: 59 })
  expect(getNodeOrThrow(restored, 'local').width).toBe(128)
  const reconnected = await io.writeDocument('pen', restored)
  const design = parsePenDocument(
    typeof reconnected.data === 'string'
      ? reconnected.data
      : new TextDecoder().decode(reconnected.data)
  )
  expect(design.children.find((node) => node.id === 'holder')?.children?.[0]?.slot).toEqual([
    'definition'
  ])
})

test('compound Pen themes retain deferred conditions and resolve the original combinations after Locate', async () => {
  const themes = { appearance: ['Light', 'Dark'], density: ['Cozy', 'Compact'] }
  const conditional = {
    type: 'number',
    value: [
      { value: 40 },
      { value: '$first:size', theme: { appearance: 'Dark', density: 'Compact' } }
    ]
  }
  const shape = (id: string, appearance: string, density: string) => ({
    id,
    type: 'rectangle',
    width: '$token-width',
    height: 45,
    theme: { appearance, density }
  })
  const consumerWithThemes = {
    ...consumer,
    themes,
    variables: { 'token-width': conditional },
    children: [
      shape('dark-compact', 'Dark', 'Compact'),
      shape('dark-cozy', 'Dark', 'Cozy'),
      { id: 'unrelated', type: 'rectangle', width: 100, height: 45 }
    ]
  }
  const sources = new Map([['second.lib.pen', bytes(library('Second', 45, 22))]])
  const readAsset = async (path: string) => sources.get(path) ?? null
  const { graph } = await io.readDocument({
    name: 'consumer.pen',
    data: bytes(consumerWithThemes),
    readAsset,
    preserveMissingPenLibraries: true
  })
  graph.updateNode('unrelated', { width: 136 })
  const archive = await io.writeDocument('brut', graph, { renderThumbnail: false })
  const archiveData =
    typeof archive.data === 'string' ? new TextEncoder().encode(archive.data) : archive.data
  const { graph: working } = await io.readDocument({ name: 'consumer.brut', data: archiveData })
  const archivedPen = await io.writeDocument('pen', working)
  const archivedDesign = parsePenDocument(
    typeof archivedPen.data === 'string'
      ? archivedPen.data
      : new TextDecoder().decode(archivedPen.data)
  )
  expect(archivedDesign.themes).toEqual(themes)
  expect(archivedDesign.variables?.['token-width']).toEqual(conditional)
  const partial = await io.writeDocument('pen', graph)
  const partialData =
    typeof partial.data === 'string' ? new TextEncoder().encode(partial.data) : partial.data
  const held = parsePenDocument(new TextDecoder().decode(partialData))
  expect(held.themes).toEqual(themes)
  expect(held.variables?.['token-width']).toEqual(conditional)
  expect(held.children.slice(0, 2)).toEqual(consumerWithThemes.children.slice(0, 2))

  const found = { ...library('First', 70, 28), variables: { size: { type: 'number', value: 88 } } }
  sources.set('relocated/first.lib.pen', bytes(found))
  const { graph: restored } = await io.readDocument({
    name: 'consumer.pen',
    data: partialData,
    readAsset,
    locatePenLibrary: async () => 'relocated/first.lib.pen'
  })
  expect(getNodeOrThrow(restored, 'dark-compact').width).toBe(88)
  expect(getNodeOrThrow(restored, 'dark-cozy').width).toBe(40)
  expect(getNodeOrThrow(restored, 'unrelated').width).toBe(136)
  const written = await io.writeDocument('pen', restored)
  const finalData =
    typeof written.data === 'string' ? new TextEncoder().encode(written.data) : written.data
  expect(parsePenDocument(new TextDecoder().decode(finalData)).themes).toEqual(themes)
  const { graph: reopened } = await io.readDocument({
    name: 'consumer.pen',
    data: finalData,
    readAsset
  })
  expect(getNodeOrThrow(reopened, 'dark-compact').width).toBe(88)
  expect(getNodeOrThrow(reopened, 'dark-cozy').width).toBe(40)
})

test('a located library keeps its alias, existing instances and overrides through Save and reopen', async () => {
  const target = 'relocated/first.lib.pen'
  const sources = new Map([
    [target, bytes(library('First', 70, 28))],
    ['decoy/first.lib.pen', bytes(library('Wrong library', 100, 19))],
    ['second.lib.pen', bytes(library('Second', 45, 22))]
  ])
  const data = bytes(consumer)
  const readAsset = async (path: string) => sources.get(path) ?? null
  const { graph } = await io.readDocument({
    name: 'consumer.pen',
    data,
    readAsset,
    locatePenLibrary: async (missing) => {
      expect(missing).toEqual({ alias: 'first', source: 'first.lib.pen' })
      return target
    }
  })
  expect(graph.getNode('first:button')?.name).toBe('First')
  expect(graph.getChildren('one')[0]).toMatchObject({ width: 30, height: 28 })
  expect(graph.getChildren('two')[0]).toMatchObject({ width: 45, height: 22 })

  const saved = await io.writeDocument('pen', graph)
  const source = typeof saved.data === 'string' ? saved.data : new TextDecoder().decode(saved.data)
  const savedDocument = parsePenDocument(source)
  expect(savedDocument.imports).toEqual({ ...consumer.imports, first: target })
  expect(savedDocument.children.map(({ id, ref }) => ({ id, ref }))).toEqual([
    { id: 'one', ref: 'first:button' },
    { id: 'two', ref: 'second:button' }
  ])
  const reopened = await io.readDocument({
    name: 'consumer.pen',
    data: bytes(savedDocument),
    readAsset
  })
  expect(reopened.graph.getChildren('one')[0]).toMatchObject({ width: 30, height: 28 })
})

test('rejects an out-of-project library without asking the host to read it', async () => {
  let reads = 0
  await expect(
    io.readDocument({
      name: 'consumer.pen',
      data: bytes({ ...consumer, imports: { first: '%2e%2e/outside.lib.pen' } }),
      readAsset: async () => {
        reads++
        return null
      }
    })
  ).rejects.toThrow('project folder')
  expect(reads).toBe(0)
})

test('reports an override target that disappeared from a linked source', async () => {
  const first = library('First', 20, 18)
  first.children[0].children[0].id = 'replacement'
  const sources = new Map([
    ['first.lib.pen', bytes(first)],
    ['second.lib.pen', bytes(library('Second', 45, 22))]
  ])
  await expect(
    io.readDocument({
      name: 'consumer.pen',
      data: bytes(consumer),
      readAsset: async (path) => sources.get(path) ?? null
    })
  ).rejects.toThrow('no longer has the target')
})

test('snapshot packages both linked libraries and resolves them from the packaged paths', async () => {
  const sources = new Map([
    ['first.lib.pen', bytes(library('First', 20, 18))],
    ['second.lib.pen', bytes(library('Second', 45, 22))]
  ])
  const { graph } = await io.readDocument({
    name: 'consumer.pen',
    data: bytes(consumer),
    readAsset: async (path) => sources.get(path) ?? null
  })
  const result = await preparePenSnapshot(
    graph,
    new Map(),
    async (path) => sources.get(path) ?? null
  )
  expect(result.missingDependencies).toEqual([])
  const archive = new Map(result.assets?.map(({ path, content }) => [path, content]))
  expect([...archive.keys()]).toEqual(['libraries/1.lib.pen', 'libraries/2.lib.pen'])
  const data = typeof result.data === 'string' ? new TextEncoder().encode(result.data) : result.data
  const { graph: restored } = await io.readDocument({
    name: 'snapshot.pen',
    data,
    readAsset: async (path) => {
      const content = archive.get(path)
      return typeof content === 'string' ? new TextEncoder().encode(content) : (content ?? null)
    }
  })
  expect(restored.getChildren('one')[0]).toMatchObject({ width: 30, height: 18 })
  expect(restored.getChildren('two')[0]).toMatchObject({ width: 45, height: 22 })
  sources.delete('first.lib.pen')
  const incomplete = await preparePenSnapshot(
    graph,
    new Map(),
    async (path) => sources.get(path) ?? null
  )
  expect(incomplete.missingDependencies).toEqual([{ kind: 'library', source: 'first.lib.pen' }])
})
