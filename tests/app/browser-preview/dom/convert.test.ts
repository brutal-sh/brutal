import { expect, spyOn, test } from 'bun:test'
import { createHash } from 'node:crypto'

import * as v from 'valibot'

import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'
import { renderNodesToImage } from '@open-pencil/core/io/formats/raster'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { extractedPageToGraph } from '@/app/browser-preview/dom/convert'
import { validateExtractedPage } from '@/app/browser-preview/dom/schema'

import { extractedFixture } from '#tests/helpers/browser-preview/extracted-page'

test('local export imports require exact explicit URL authorization and request identity', () => {
  const url = 'file:///design/owned-export.html'
  const page = { ...extractedFixture(), url }
  expect(() => validateExtractedPage(page, page.requestId, url)).toThrow()
  expect(validateExtractedPage(page, page.requestId, url, url).url).toBe(url)
  expect(() =>
    validateExtractedPage({ ...page, url: 'file:///design/another.html' }, page.requestId, url, url)
  ).toThrow()
  expect(() => validateExtractedPage(page, crypto.randomUUID(), url, url)).toThrow('expired')
})

test('only opted-in HTML metadata survives browser import, Save and reopen', async () => {
  const io = new IORegistry(BUILTIN_IO_FORMATS)
  const page = extractedFixture()
  page.url = 'https://example.test/items?token=private-marker#secret-marker'
  const button = page.nodes[1]
  button.tag = 'button'
  button.attributes = { pencilPickId: 'forged' }
  expect(() => validateExtractedPage(page, page.requestId, page.url, undefined, true)).toThrow(
    'unexpected HTML'
  )
  button.attributes = { htmlId: 'qa-save', qaAction: 'save' }
  expect(() => validateExtractedPage(page, page.requestId, page.url)).toThrow('unexpected HTML')
  const validated = validateExtractedPage(page, page.requestId, page.url, undefined, true)
  const { graph } = extractedPageToGraph(validated)
  const metadata = {
    ...button.attributes,
    type: 'dom-import',
    sourceUrl: 'https://example.test/items',
    tag: 'button'
  }
  for (const format of ['pen', 'brut'] as const) {
    const saved = await io.writeDocument(format, graph)
    const data = typeof saved.data === 'string' ? new TextEncoder().encode(saved.data) : saved.data
    const { graph: reopened } = await io.readDocument({ name: `Import.${format}`, data })
    const layers = [...reopened.nodes.values()]
    expect(JSON.stringify(layers.flatMap((node) => node.pluginData))).not.toMatch(
      /private-marker|secret-marker/
    )
    const layer = layers.find((node) => node.name === 'button')
    const entry = layer?.pluginData.find(({ key }) => key === 'dom-import')
    const stored = v.safeParse(
      v.pipe(v.string(), v.parseJson(), v.record(v.string(), v.string())),
      entry?.value
    )
    expect(stored.output).toEqual(metadata)
  }
})

test('measured nested page becomes independently editable text and frames at recorded positions', () => {
  const page = extractedFixture()
  const { graph, root } = extractedPageToGraph(
    validateExtractedPage(page, page.requestId, page.url)
  )
  expect(root).toMatchObject({ name: 'Imported page', width: 800, height: 600, layoutMode: 'NONE' })
  const section = [...graph.nodes.values()].find((node) => node.name === 'section')
  expect(section).toMatchObject({ x: 24, y: 30, width: 320, height: 100 })
  const text = [...graph.nodes.values()].find((node) => node.type === 'TEXT')
  expect(text).toMatchObject({
    text: 'Editable heading',
    x: 0,
    y: 0,
    width: 200,
    height: 24,
    fontSize: 20
  })
  const wrapper = graph.getNode(text?.parentId ?? '')
  expect(wrapper).toMatchObject({ x: 16, y: 16, parentId: section?.id })
  expect(section?.fills[0].type).toBe('SOLID')
})

test('rejects stale responses, missing parents, malformed dimensions and explicit unsupported content', () => {
  const fixture = extractedFixture()
  const validate = (value: unknown) => validateExtractedPage(value, fixture.requestId, fixture.url)
  expect(() => validate({ ...fixture, requestId: crypto.randomUUID() })).toThrow('expired')
  expect(() => validate({ ...fixture, width: Infinity })).toThrow('invalid')
  const badParent = extractedFixture()
  badParent.nodes[1].parentId = 'node-99'
  expect(() => validate(badParent)).toThrow('hierarchy')
  expect(() =>
    validate({
      ...fixture,
      diagnostics: [{ path: 'body/iframe[0]', message: 'Unsupported frame' }]
    })
  ).toThrow('body/iframe[0]')
  const image = extractedFixture()
  image.nodes[1].tag = 'img'
  expect(() => validate(image)).toThrow('image pixels are missing')
  image.nodes[1].image = 'data:image/png;base64,SGVsbG8='
  expect(() => validate(image)).toThrow('not PNG')
})

test('keeps captured regions labeled alongside editable text and rejects missing pixels', () => {
  const page = extractedFixture()
  const captured = {
    id: 'node-3',
    parentId: 'node-1',
    type: 'element',
    tag: 'img',
    path: 'body/section[0]/figure[1]',
    box: { x: 24, y: 56, width: 160, height: 48 },
    style: {},
    rasterized: 'image-comparison'
  } as const
  expect(() =>
    validateExtractedPage({ ...page, nodes: [...page.nodes, captured] }, page.requestId, page.url)
  ).toThrow('captured image pixels are missing')
  const image =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADElEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  page.nodes.push({ ...captured, image })
  const { graph } = extractedPageToGraph(validateExtractedPage(page, page.requestId, page.url))
  expect(
    [...graph.nodes.values()].find((node) => node.name === 'Comparison artwork (image)')
  ).toMatchObject({ width: 160, height: 48, fills: [{ type: 'IMAGE' }] })
  expect([...graph.nodes.values()].find((node) => node.type === 'TEXT')).toMatchObject({
    text: 'Editable heading'
  })
})

function headlineGraph() {
  const fixture = extractedFixture()
  const heading = fixture.nodes.find((node) => node.type === 'text')
  if (!heading) throw new Error('Expected a measured heading')
  heading.text = 'Shape the work.'
  heading.box.width = 760
  heading.box.height = 127.0701
  heading.style.color = 'rgb(20, 20, 20)'
  heading.style['font-size'] = '105.02px'
  heading.style['font-weight'] = '430'
  heading.style['line-height'] = '98.7188px'
  heading.singleLine = true
  const { graph } = extractedPageToGraph(
    validateExtractedPage(fixture, fixture.requestId, fixture.url)
  )
  return graph
}

function headlineProbes(ck: Awaited<ReturnType<typeof getCanvasKit>>, renderer: SkiaRenderer) {
  function exportHeadline(document: SceneGraph) {
    const node = [...document.nodes.values()].find((item) => item.text === 'Shape the work.')
    if (!node) throw new Error('Expected the editable headline')
    const page = document.getPages()[0]
    const png = renderNodesToImage(ck, renderer, document, page.id, [node.id], {
      scale: 1,
      format: 'PNG'
    })
    if (!png) throw new Error('Expected a headline PNG')
    return png
  }

  function pngHash(bytes: Uint8Array) {
    return createHash('sha256').update(bytes).digest('hex')
  }

  function hasInk(png: Uint8Array) {
    const image = ck.MakeImageFromEncoded(png)
    if (!image) throw new Error('Expected a decodable PNG')
    try {
      const pixels = image.readPixels(0, 0, {
        width: image.width(),
        height: image.height(),
        colorType: ck.ColorType.RGBA_8888,
        alphaType: ck.AlphaType.Unpremul,
        colorSpace: ck.ColorSpace.SRGB
      })
      return (
        pixels instanceof Uint8Array && pixels.some((value, index) => index % 4 === 3 && value > 0)
      )
    } finally {
      image.delete()
    }
  }

  return { exportHeadline, pngHash, hasInk }
}

test('browser-imported text exports the same pixels after a Brutal save and reopen', async () => {
  const graph = headlineGraph()
  const ck = await getCanvasKit()
  const surface = ck.MakeSurface(1, 1)
  if (!surface) throw new Error('Expected a test render surface')
  const renderer = new SkiaRenderer(ck, surface)
  const io = new IORegistry(BUILTIN_IO_FORMATS)

  const { exportHeadline, pngHash, hasInk } = headlineProbes(ck, renderer)
  try {
    await renderer.loadFonts()
    const before = exportHeadline(graph)
    expect(hasInk(before)).toBe(true)
    const snapshot = await Bun.file(
      new URL('./fixtures/browser-heading.png', import.meta.url)
    ).bytes()
    expect(pngHash(before)).toBe(pngHash(snapshot))
    const saved = await io.writeDocument('brut', graph, undefined, { canvasKit: ck, renderer })
    if (typeof saved.data !== 'string') throw new Error('Expected the native document envelope')
    const { graph: reopened } = await io.readDocument({
      name: 'Browser import.brut',
      data: new TextEncoder().encode(saved.data)
    })
    const reopenedText = [...reopened.nodes.values()].find(
      (node) => node.text === 'Shape the work.'
    )
    expect(reopenedText).toMatchObject({ fontWeight: 430 })
    expect(reopenedText?.derivedTextGlyphs?.length).toBeGreaterThan(0)
    expect(pngHash(exportHeadline(reopened))).toBe(pngHash(before))

    const readiness = spyOn(renderer, 'nodeFontReadiness').mockReturnValue('exhausted')
    try {
      const fallback = exportHeadline(reopened)
      expect(hasInk(fallback)).toBe(true)
      expect(pngHash(fallback)).not.toBe(pngHash(before))
    } finally {
      readiness.mockRestore()
    }
  } finally {
    renderer.destroy()
  }
})
