import {
  createCanvasKitRasterCodec,
  headlessRenderNodes,
  initCanvasKit
} from '@open-pencil/core/io/formats/raster'

import { extractedPageToGraph } from '@/app/browser-preview/dom/convert'

import { expect, test } from '#tests/e2e/fixtures'
import { readFixture, readCurrentPage } from '#tests/helpers/browser/extract-page'

test('retains sticky overlay order and captures its position at the current scroll offset', async ({
  page
}) => {
  const atTop = await readFixture(
    page,
    `
    <style>
      body { margin:0; position:relative }
      header, nav, aside { position:sticky; top:0; height:40px }
      header { z-index:5; background:#b26639 }
      nav, aside { z-index:2; margin-top:-40px; background:#922305 }
      main { height:1200px; background:#1475a9 }
      body::after { content:''; position:absolute; display:block; top:135px; left:20px;
        width:20px; height:20px; background:#0a0a0a }
    </style>
    <header>Top overlay</header><nav>Lower first</nav><aside>Lower second</aside><main>Body</main>
  `
  )
  await page.evaluate(() => scrollTo(0, 128))
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(128)
  const atOverlap = await readCurrentPage(page)
  const painted = await page.evaluate(() =>
    document
      .elementsFromPoint(25, 12)
      .map((element) => element.localName)
      .filter((tag) => ['header', 'nav', 'aside', 'main'].includes(tag))
  )
  expect(painted).toEqual(['header', 'aside', 'nav', 'main'])

  for (const [capture, offset] of [
    [atTop, 0],
    [atOverlap, 128]
  ] as const) {
    const { graph } = extractedPageToGraph(capture)
    const body = [...graph.getAllNodes()].find((node) => node.name === 'body')
    expect(body).toBeDefined()
    if (!body) throw new Error('The imported body layer is missing')
    const layers = graph.getChildren(body.id)
    expect(layers.map((layer) => layer.name)).toEqual(['main', '::after', 'nav', 'aside', 'header'])
    expect(
      layers
        .filter((layer) => ['header', 'nav', 'aside'].includes(layer.name))
        .map((layer) => layer.y)
    ).toEqual([offset, offset, offset])
    expect(layers[0].y).toBe(40)
    expect(layers[1].y).toBe(135)
  }
})

test('imports overlapping positioned siblings in their CSS paint order', async ({ page }) => {
  const capture = await readFixture(
    page,
    `<style>
      body { margin:0; width:160px; height:120px; position:relative }
      main, aside { position:absolute; width:80px; height:80px }
      main { left:10px; top:10px; z-index:4; background:#d43220 }
      aside { left:30px; top:30px; z-index:2; background:#165cbe }
    </style><main></main><aside></aside>`
  )
  expect(await page.evaluate(() => document.elementFromPoint(50, 50)?.localName)).toBe('main')

  const { graph } = extractedPageToGraph(capture)
  const body = [...graph.getAllNodes()].find((node) => node.name === 'body')
  if (!body) throw new Error('The imported body layer is missing')
  expect(graph.getChildren(body.id).map((layer) => layer.name)).toEqual(['aside', 'main'])
  const bytes = await headlessRenderNodes(graph, graph.getPages()[0].id, [body.id], {
    format: 'PNG',
    scale: 1
  })
  if (!bytes) throw new Error('The imported stacking fixture produced no PNG')
  const image = createCanvasKitRasterCodec(await initCanvasKit()).decode(bytes)
  if (!image) throw new Error('The imported stacking fixture PNG could not be decoded')
  const offset = (50 * image.width + 50) * 4
  expect(Array.from(image.data.subarray(offset, offset + 4))).toEqual([212, 50, 32, 255])
})

test('refuses sticky stacking through unsupported ancestor and top-layer contexts', async ({
  page
}) => {
  await expect(
    readFixture(
      page,
      `<main><header style="position:sticky;top:0;z-index:2">Nested sticky overlay</header></main>`
    )
  ).rejects.toThrow(/body\/main\[.*\]\/header.*stacking order/)
  await expect(
    readFixture(
      page,
      `<header style="position:sticky;top:0;z-index:5">Header below modal</header>
      <dialog>Top layer</dialog><script>document.querySelector('dialog').showModal()</script>`
    )
  ).rejects.toThrow(/body\/header.*stacking order/)
  await expect(
    readFixture(
      page,
      `<header style="position:sticky;top:0;z-index:5">Sticky overlay</header>
      <main style="position:relative;z-index:8;visibility:hidden">
        <p style="visibility:visible">Visible descendant of a hidden stacking context</p>
      </main>`
    )
  ).rejects.toThrow(/body\/main.*hidden stacking context/)
  await expect(
    readFixture(
      page,
      `<header style="position:sticky;top:0;z-index:5;rotate:10deg">Rotated sticky overlay</header>`
    )
  ).rejects.toThrow(/body\/header.*stacking order/)
})
