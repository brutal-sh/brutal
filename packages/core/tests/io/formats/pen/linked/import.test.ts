import { expect, test } from 'bun:test'
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expectDefined, getNodeOrThrow } from '#core-tests/helpers/assert'

import { BUILTIN_IO_FORMATS, IORegistry, preparePenSnapshot } from '@open-pencil/core/io'
import { parsePenDocument } from '@open-pencil/pen'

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
