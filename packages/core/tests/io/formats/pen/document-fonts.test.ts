import { expect, test } from 'bun:test'

import { expectDefined, getNodeOrThrow } from '#core-tests/helpers/assert'

import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { SkiaRenderer } from '#core/canvas/renderer'
import { getCanvasKit } from '#core/canvaskit'
import { createEditor } from '#core/editor/create'
import { documentFontStatus } from '#core/text/font/status'
import { fontManager } from '#core/text/fonts'

const io = new IORegistry(BUILTIN_IO_FORMATS)
const family = 'Document Font Fixture'
const content = 'WWW Minimum mm'
const missingDesign = new TextEncoder().encode(
  JSON.stringify({
    version: '2.22',
    fonts: [{ name: family, url: './font.ttf' }],
    children: [
      {
        id: 'text',
        type: 'text',
        textGrowth: 'auto',
        fontFamily: family,
        fontSize: 36,
        fill: '#000000',
        content
      }
    ]
  })
)
async function fontFixture(name: string): Promise<Uint8Array> {
  const bytes = await fontManager.fetchBundledFont(name)
  if (!bytes) throw new Error('Could not load the bundled test font')
  return new Uint8Array(bytes)
}

test('same-name linked faces produce independent text metrics and preserve the authored family', async () => {
  const [narrowBytes, wideBytes] = await Promise.all([
    fontFixture('/Anton-Regular.ttf'),
    fontFixture('/Inter-SemiBold.ttf')
  ])
  const open = (name: string, bytes: Uint8Array | null) =>
    io.readDocument({
      name,
      data: missingDesign,
      readAsset: async (path) => (path === './font.ttf' ? bytes : null)
    })
  const [{ graph: narrow }, { graph: wide }] = await Promise.all([
    open('narrow.pen', narrowBytes),
    open('wide.pen', wideBytes)
  ])
  const a = getNodeOrThrow(narrow, 'text')
  const b = getNodeOrThrow(wide, 'text')
  expect(a.fontFamily).toBe(family)
  expect(b.fontFamily).toBe(family)
  expect(Math.abs(a.width - b.width)).toBeGreaterThan(15)
  expect(fontManager.isLoaded(family)).toBe(false)
  expect(documentFontStatus(narrow, narrow.rootId).faces).toMatchObject([
    { family, style: 'Regular', status: 'available' }
  ])
  const narrowWidth = a.width

  const ck = await getCanvasKit()
  const surface = expectDefined(ck.MakeSurface(410, 75))
  const renderer = new SkiaRenderer(ck, surface)
  const editor = createEditor({ graph: narrow })
  const canvas = surface.getCanvas()
  const png = () => {
    const image = expectDefined(surface.makeImageSnapshot())
    try {
      return expectDefined(image.encodeToBytes())
    } finally {
      image.delete()
    }
  }
  const draw = (graph: SceneGraph) => {
    canvas.clear(ck.WHITE)
    renderer.renderSceneToCanvas(canvas, graph, expectDefined(graph.getPages()[0]).id)
    surface.flush()
    return png()
  }
  try {
    await renderer.loadFonts()
    editor.setCanvasKit(ck, renderer)
    expect(renderer.nodeFontReadiness(a)).toBe('ready')
    canvas.clear(ck.WHITE)
    const blank = png()
    const first = draw(narrow)
    const second = draw(wide)
    expect(first).not.toEqual(blank)
    expect(second).not.toEqual(blank)
    expect(first).not.toEqual(second)
    expect(draw(narrow)).toEqual(first)
    expect(renderer.fontGraph).toBe(narrow)

    editor.updateNodeWithUndo('text', { text: content + ' mmmm' }, 'Edit text')
    expect(getNodeOrThrow(narrow, 'text').width).toBeGreaterThan(narrowWidth)
    expect(draw(narrow)).not.toEqual(first)
    editor.undo.undo()
    expect(getNodeOrThrow(narrow, 'text').width).toBe(narrowWidth)
    expect(draw(narrow)).toEqual(first)
  } finally {
    editor.dispose()
    renderer.destroy()
  }

  const { graph: missing } = await open('unavailable.pen', null)
  const unavailable = getNodeOrThrow(missing, 'text')
  expect(unavailable.fontFamily).toBe(family)
  expect(unavailable.width).not.toBe(narrowWidth)
  expect(documentFontStatus(missing, missing.rootId).issues).toMatchObject([{ family }])
  const { graph: restored } = await open('unavailable.pen', narrowBytes)
  expect(getNodeOrThrow(restored, 'text').width).toBe(narrowWidth)

  const saved = await io.writeDocument('brut', narrow, { renderThumbnail: false })
  if (typeof saved.data !== 'string') throw new Error('Expected a Brutal document envelope')
  const { graph: reopened } = await io.readDocument({
    name: 'relocated.brut',
    data: new TextEncoder().encode(saved.data),
    readAsset: async (path) => (path === './font.ttf' ? narrowBytes : null)
  })
  const reopenedPage = expectDefined(reopened.getPages()[0])
  const reopenedText = expectDefined(reopened.getChildren(reopenedPage.id)[0])
  expect(reopenedText.fontFamily).toBe(family)
  expect(reopenedText.width).toBe(narrowWidth)
  expect(documentFontStatus(reopened, reopened.rootId).faithful).toBe(true)
})
