import { expect, test } from 'bun:test'

import { expectDefined, getNodeOrThrow } from '#core-tests/helpers/assert'

import { BUILTIN_IO_FORMATS, IORegistry, preparePenSnapshot } from '@open-pencil/core/io'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { getCanvasKit } from '#core/canvaskit'
import { createEditor } from '#core/editor/create'
import { headlessRenderNodes } from '#core/io/formats/raster'
import { resolveDocumentText } from '#core/text/font/document'
import { loadDocumentFonts } from '#core/text/font/document/load'
import { documentFontStatus } from '#core/text/font/status'
import { fontManager } from '#core/text/fonts'

const io = new IORegistry(BUILTIN_IO_FORMATS)
const encode = (value: object) => new TextEncoder().encode(JSON.stringify(value))
const asBytes = (data: string | Uint8Array) =>
  typeof data === 'string' ? new TextEncoder().encode(data) : data
const family = 'Shared Fixture Name'
const font = { name: family, url: './fonts/font.ttf' }
const libraryFile = 'kit/buttons.lib.pen'
const libraryFont = 'kit/fonts/font.ttf'
const label = {
  type: 'text',
  fontFamily: family,
  fontSize: 36,
  content: 'WWW Minimum mm',
  fill: '#111111'
}
const consumer = encode({
  version: '2.22',
  fonts: [font],
  imports: { ui: libraryFile },
  children: [
    { id: 'own', name: 'Consumer font', ...label },
    { id: 'inherited', type: 'ref', ref: 'ui:button' },
    {
      id: 'override',
      type: 'ref',
      ref: 'ui:button',
      descendants: { 'ui:label': { fontFamily: family, name: 'Consumer override' } }
    }
  ]
})
const library = encode({
  version: '2.22',
  fonts: [font],
  children: [
    {
      id: 'button',
      type: 'frame',
      layout: 'none',
      reusable: true,
      width: 500,
      height: 60,
      children: [{ id: 'label', name: 'Library font', ...label }]
    }
  ]
})

const reader = (files: Map<string, Uint8Array>) => async (url: string) => files.get(url) ?? null
function open(files: Map<string, Uint8Array>, data: Uint8Array = consumer, name = 'consumer.pen') {
  return io.readDocument({ name, data, readAsset: reader(files) })
}

async function project() {
  const [consumerFont, sourceFont] = await Promise.all([
    fontManager.fetchBundledFont('/Inter-SemiBold.ttf'),
    fontManager.fetchBundledFont('/Anton-Regular.ttf')
  ])
  return new Map([
    [libraryFile, library],
    ['./fonts/font.ttf', new Uint8Array(expectDefined(consumerFont))],
    [libraryFont, new Uint8Array(expectDefined(sourceFont))]
  ])
}

function checkFonts(graph: SceneGraph) {
  const page = expectDefined(graph.getPages()[0])
  const [local, libraryRef, explicitRef] = graph.getChildren(page.id)
  const inherited = expectDefined(graph.getChildren(libraryRef.id)[0])
  const overridden = expectDefined(graph.getChildren(explicitRef.id)[0])
  expect([local.fontFamily, inherited.fontFamily, overridden.fontFamily]).toEqual([
    family,
    family,
    family
  ])
  const localFace = resolveDocumentText(graph, local).fontFamily
  const sourceFace = resolveDocumentText(graph, inherited).fontFamily
  expect(localFace).not.toBe(family)
  expect(sourceFace).not.toBe(localFace)
  expect(sourceFace).not.toBe(family)
  expect(resolveDocumentText(graph, overridden).fontFamily).toBe(localFace)
  expect(Math.abs(inherited.width - local.width)).toBeGreaterThan(15)
}

test('uses separate library and consumer font files through native and interchange save', async () => {
  const files = await project()
  const { graph } = await open(files)
  checkFonts(graph)
  const native = await io.writeDocument('brut', graph, { renderThumbnail: false })
  const { graph: reopened } = await open(files, asBytes(native.data), 'consumer.brut')
  checkFonts(reopened)
  const exported = await io.writeDocument('pen', reopened)
  const { graph: pen } = await open(files, asBytes(exported.data))
  checkFonts(pen)
})

test('native reopen renders the consumer face for a same-name instance override', async () => {
  const files = await project()
  const { graph } = await open(files)
  const native = await io.writeDocument('brut', graph, { renderThumbnail: false })
  const { graph: reopened } = await open(files, asBytes(native.data), 'consumer.brut')
  const ck = await getCanvasKit()

  async function renderedWidth(scene: SceneGraph, label: string) {
    const page = expectDefined(scene.getPages()[0])
    const labels = scene.getChildren(page.id).flatMap((node) => scene.getChildren(node.id))
    const node = expectDefined(labels.find((text) => text.name === label))
    const png = expectDefined(
      await headlessRenderNodes(scene, page.id, [node.id], { trimTransparent: true })
    )
    const image = expectDefined(ck.MakeImageFromEncoded(new Uint8Array(png)))
    try {
      return image.width()
    } finally {
      image.delete()
    }
  }

  const before = await renderedWidth(graph, 'Consumer override')
  const reopenedOverride = await renderedWidth(reopened, 'Consumer override')
  const reopenedInherited = await renderedWidth(reopened, 'Library font')
  expect(Math.abs(reopenedOverride - before)).toBeLessThanOrEqual(1)
  expect(reopenedOverride - reopenedInherited).toBeGreaterThan(15)
})

test('reports a missing linked font separately and restores it in the snapshot', async () => {
  const files = await project()
  const exact = expectDefined(files.get(libraryFont))
  files.delete(libraryFont)
  const { graph } = await open(files)
  const title = expectDefined(graph.getChildren('inherited')[0])
  const own = getNodeOrThrow(graph, 'own')
  expect(resolveDocumentText(graph, title).fontFamily).toBe(family)
  expect(resolveDocumentText(graph, own).fontFamily).not.toBe(family)
  const status = documentFontStatus(graph, expectDefined(graph.getPages()[0]).id)
  expect(status.issues.flatMap((face) => face.nodeNames)).toEqual(['Library font'])
  const missing = await preparePenSnapshot(graph, new Map(), reader(files))
  expect(missing.missingDependencies).toEqual([{ kind: 'font', source: libraryFont }])
  files.set(libraryFont, exact)
  const exported = await preparePenSnapshot(graph, new Map(), reader(files))
  expect(exported.missingDependencies).toEqual([])
  const archive = new Map(exported.assets?.map((asset) => [asset.path, asBytes(asset.content)]))
  const { graph: restored } = await open(archive, asBytes(exported.data))
  checkFonts(restored)
})

test('choosing the consumer font on an inherited label is undoable', async () => {
  const files = await project()
  const { graph } = await open(files)
  const editor = createEditor({ graph })
  try {
    const local = getNodeOrThrow(graph, 'own')
    const id = expectDefined(graph.getChildren('inherited')[0]).id
    const sourceFace = resolveDocumentText(graph, getNodeOrThrow(graph, id)).fontFamily
    editor.updateNodeWithUndo(id, { fontFamily: family }, 'Choose font')
    expect(resolveDocumentText(graph, getNodeOrThrow(graph, id)).fontFamily).toBe(
      resolveDocumentText(graph, local).fontFamily
    )
    editor.undo.undo()
    expect(resolveDocumentText(graph, getNodeOrThrow(graph, id)).fontFamily).toBe(sourceFace)
  } finally {
    editor.dispose()
  }
})

test('retry loads a restored library font in the already-open graph', async () => {
  const files = await project()
  const exact = expectDefined(files.get(libraryFont))
  files.delete(libraryFont)
  const { graph } = await open(files)
  const page = expectDefined(graph.getPages()[0])
  expect(documentFontStatus(graph, page.id).faithful).toBe(false)
  files.set(libraryFont, exact)
  await loadDocumentFonts(graph, { readAsset: reader(files) })
  expect(documentFontStatus(graph, page.id).faithful).toBe(true)
  const own = getNodeOrThrow(graph, 'own')
  const title = expectDefined(graph.getChildren('inherited')[0])
  expect(resolveDocumentText(graph, title).fontFamily).not.toBe(
    resolveDocumentText(graph, own).fontFamily
  )
})
