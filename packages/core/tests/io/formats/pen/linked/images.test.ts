import { expect, test } from 'bun:test'

import { expectDefined, getNodeOrThrow } from '#core-tests/helpers/assert'

import { BUILTIN_IO_FORMATS, IORegistry, preparePenSnapshot } from '@open-pencil/core/io'
import { parsePenDocument } from '@open-pencil/pen'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { getCanvasKit } from '#core/canvaskit'

const io = new IORegistry(BUILTIN_IO_FORMATS)
const bytes = (value: object) => new TextEncoder().encode(JSON.stringify(value))
const asBytes = (data: string | Uint8Array) =>
  typeof data === 'string' ? new TextEncoder().encode(data) : data
const paint = { type: 'image', url: './art/logo.png', mode: 'cover' }
const consumer = bytes({
  version: '2.22',
  imports: { ui: 'kit/brand.lib.pen' },
  children: [
    { id: 'local', type: 'rectangle', width: 80, height: 50, fill: paint },
    { id: 'card', type: 'ref', ref: 'ui:card', descendants: { 'ui:icon': { width: 36 } } }
  ]
})
const design = {
  version: '2.22',
  children: [
    {
      id: 'card',
      type: 'frame',
      width: 100,
      height: 100,
      layout: 'none',
      reusable: true,
      children: [{ id: 'icon', type: 'rectangle', width: 24, height: 24, fill: paint }]
    }
  ]
}
const imagePath = 'kit/art/logo.png'
const libraryPath = 'kit/brand.lib.pen'

async function pngs() {
  const ck = await getCanvasKit()
  const surface = expectDefined(ck.MakeSurface(4, 4))
  try {
    return [ck.RED, ck.BLUE].map((color) => {
      surface.getCanvas().clear(color)
      const snapshot = surface.makeImageSnapshot()
      try {
        return new Uint8Array(expectDefined(snapshot.encodeToBytes()))
      } finally {
        snapshot.delete()
      }
    })
  } finally {
    surface.delete()
  }
}

function reader(files: Map<string, Uint8Array>) {
  return async (path: string) => files.get(path) ?? null
}

function open(files: Map<string, Uint8Array>, data: Uint8Array = consumer) {
  return io.readDocument({ name: 'consumer.pen', data, readAsset: reader(files) })
}

function layer(graph: SceneGraph) {
  return expectDefined(graph.getChildren('card')[0])
}

function imageBytes(graph: SceneGraph, id: string) {
  const paint = expectDefined(getNodeOrThrow(graph, id).fills[0])
  return paint.imageHash ? graph.images.get(paint.imageHash) : undefined
}

test('reads an inherited image beside its library and keeps the link when exported', async () => {
  const [localImage, libraryImage] = await pngs()
  const files = new Map([
    [libraryPath, bytes(design)],
    ['./art/logo.png', localImage],
    [imagePath, libraryImage]
  ])
  const { graph } = await open(files)
  expect(imageBytes(graph, 'local')).toEqual(localImage)
  expect(imageBytes(graph, layer(graph).id)).toEqual(libraryImage)
  expect(layer(graph).width).toBe(36)
  const result = await io.writeDocument('pen', graph)
  const output = asBytes(result.data)
  const saved = parsePenDocument(new TextDecoder().decode(output))
  expect(saved.imports).toEqual({ ui: libraryPath })
  expect(saved.children[1].descendants).toEqual({ 'ui:icon': { width: 36 } })
  const { graph: reopened } = await open(files, output)
  expect(imageBytes(reopened, layer(reopened).id)).toEqual(libraryImage)
})

test('keeps a missing library image reference and restores it from a snapshot after retry', async () => {
  const [localImage, libraryImage] = await pngs()
  const files = new Map([
    [libraryPath, bytes(design)],
    ['./art/logo.png', localImage]
  ])
  const { graph } = await open(files)
  expect(layer(graph).fills[0].imageSource?.url).toBe(imagePath)
  expect(imageBytes(graph, layer(graph).id)).toBeUndefined()
  const missing = await preparePenSnapshot(graph, new Map(), reader(files))
  expect(missing.missingDependencies).toContainEqual({ kind: 'image', source: imagePath })
  files.set(imagePath, libraryImage)
  const restored = await preparePenSnapshot(graph, new Map(), reader(files))
  expect(restored.missingDependencies).toEqual([])
  const packaged = new Map(restored.assets?.map((asset) => [asset.path, asBytes(asset.content)]))
  const { graph: reopened } = await open(packaged, asBytes(restored.data))
  expect(imageBytes(reopened, 'local')).toEqual(localImage)
  expect(imageBytes(reopened, layer(reopened).id)).toEqual(libraryImage)
  expect(layer(reopened).width).toBe(36)
})

test('resolves a shared image inside the project and rewrites its path in the snapshot library', async () => {
  const [localImage, libraryImage] = await pngs()
  const sharedPath = 'shared/logo%20blue.png'
  const library = {
    ...design,
    children: design.children.map((frame) => ({
      ...frame,
      children: frame.children.map((child) => ({
        ...child,
        fill: { ...paint, url: '../shared/logo%2520blue.png' }
      }))
    }))
  }
  const files = new Map([
    [libraryPath, bytes(library)],
    ['./art/logo.png', localImage],
    [sharedPath, libraryImage]
  ])
  const { graph } = await open(files)
  expect(imageBytes(graph, layer(graph).id)).toEqual(libraryImage)
  const exported = await preparePenSnapshot(graph, new Map(), reader(files))
  expect(exported.missingDependencies).toEqual([])
  const location = 'libraries/1/images/1.png'
  expect(exported.sources.get(location)).toBe(sharedPath)
  const packed = new Map(exported.assets?.map((asset) => [asset.path, asBytes(asset.content)]))
  expect(packed.get(location)).toEqual(libraryImage)
  const { graph: reopened } = await open(packed, asBytes(exported.data))
  expect(imageBytes(reopened, layer(reopened).id)).toEqual(libraryImage)
})

test('checks a library image path against the project before reading assets', async () => {
  const library = {
    ...design,
    children: design.children.map((frame) => ({
      ...frame,
      fill: { ...paint, url: '../../missing.png' }
    }))
  }
  const paths: string[] = []
  await expect(
    io.readDocument({
      name: 'consumer.pen',
      data: consumer,
      readAsset: async (path) => {
        paths.push(path)
        return path === libraryPath ? bytes(library) : null
      }
    })
  ).rejects.toThrow('stay in the project folder')
  expect(paths).toEqual([libraryPath])
})
