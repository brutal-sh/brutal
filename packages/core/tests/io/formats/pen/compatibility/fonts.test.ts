import { expect, test } from 'bun:test'

import { BUILTIN_IO_FORMATS, IORegistry, penFormat, preparePenSnapshot } from '@open-pencil/core/io'
import { parsePenDocument } from '@open-pencil/pen'

import { fontManager } from '#core/text/fonts'

const font = {
  name: 'Fixture Relative Inter',
  url: './fonts/inter.ttf',
  weight: [100, 900],
  axes: [{ tag: 'wght', start: 100, end: 900 }]
}
const encode = (text: string) => new TextEncoder().encode(text)

test('public Pen IO refuses malformed custom fonts before loading external assets and keeps source bytes', async () => {
  const data = new TextEncoder().encode(
    JSON.stringify({
      version: '2.22',
      fonts: [{ name: font.name, url: 401 }],
      children: [
        {
          id: 'image',
          type: 'rectangle',
          width: 64,
          height: 32,
          fill: { type: 'image', url: './image.png' }
        }
      ]
    })
  )
  const original = data.slice()
  let reads = 0
  await expect(
    new IORegistry([penFormat]).readDocument({
      name: 'custom-font.pen',
      data,
      readAsset: () => {
        reads++
        return Promise.resolve(null)
      }
    })
  ).rejects.toMatchObject({
    code: 'pen-import-loss',
    diagnostics: [expect.objectContaining({ code: 'unsupported-font', path: '/fonts' })]
  })
  expect(reads).toBe(0)
  expect(data).toEqual(original)
})

test('public Pen IO accepts an empty custom-font list without changing ordinary geometry', async () => {
  const loaded = await new IORegistry([penFormat]).readDocument({
    name: 'empty-fonts.pen',
    data: new TextEncoder().encode(
      JSON.stringify({
        version: '2.22',
        fonts: [],
        children: [{ id: 'box', type: 'rectangle', width: 64, height: 32 }]
      })
    )
  })
  expect(loaded.graph.getNode('box')).toMatchObject({ type: 'RECTANGLE', width: 64, height: 32 })
})

test('supported custom fonts survive saves and are packaged when their local file is restored', async () => {
  const io = new IORegistry(BUILTIN_IO_FORMATS)
  const design = {
    version: '2.22',
    fonts: [font],
    children: [{ id: 'box', type: 'rectangle', width: 64, height: 32 }]
  }
  const { graph } = await io.readDocument({
    name: 'owned.pen',
    data: encode(JSON.stringify(design))
  })
  const expectFonts = async (source = graph) => {
    const saved = await io.writeDocument('pen', source)
    if (typeof saved.data !== 'string') throw new Error('Expected editable JSON')
    expect(parsePenDocument(saved.data).fonts).toEqual([font])
  }
  await expectFonts()
  const native = await io.writeDocument('brut', graph, { renderThumbnail: false })
  if (typeof native.data !== 'string') throw new Error('Expected native document envelope')
  const reopened = await io.readDocument({ name: 'owned.brut', data: encode(native.data) })
  await expectFonts(reopened.graph)

  const missing = await preparePenSnapshot(graph, new Map(), async () => null)
  expect(missing.missingDependencies).toEqual([{ kind: 'font', source: './fonts/inter.ttf' }])
  expect(missing.assets).toEqual([])
  if (typeof missing.data !== 'string') throw new Error('Expected editable package design')
  expect(parsePenDocument(missing.data).fonts).toBeUndefined()

  const fontData = await fontManager.fetchBundledFont('/InterVariable.ttf')
  if (!fontData) throw new Error('Bundled Inter fixture unavailable')
  const bytes = new Uint8Array(fontData)
  const restored = await preparePenSnapshot(graph, new Map(), async (path) =>
    path === font.url ? bytes : null
  )
  expect(restored.missingDependencies).toEqual([])
  expect(restored.assets).toEqual([{ path: 'fonts/1.ttf', content: bytes }])
  if (typeof restored.data !== 'string') throw new Error('Expected editable package design')
  expect(parsePenDocument(restored.data).fonts).toEqual([{ ...font, url: 'fonts/1.ttf' }])
  await expectFonts()
})
