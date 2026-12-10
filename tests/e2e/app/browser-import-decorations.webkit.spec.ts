import type { Page } from '@playwright/test'

import {
  createCanvasKitRasterCodec,
  headlessRenderNodes,
  initCanvasKit
} from '@open-pencil/core/io/formats/raster'
import type { RGBAImage } from '@open-pencil/core/io/formats/raster'

import { extractedPageToGraph } from '@/app/browser-preview/dom/convert'

import { expect, test } from '#tests/e2e/fixtures'
import { readFixture } from '#tests/helpers/browser/extract-page'

const gridMarkup = `
    <style>
      body {margin:0}
      section {display:grid; grid-template-columns:60px 20px 60px 20px 60px;
        align-items:center; width:220px; height:60px; background:#fff}
      article {position:relative; height:30px; border:1px solid #444;
        box-sizing:border-box; background:#345}
      .art {position:relative; display:block; width:50px; height:28px; overflow:clip}
      .art i {position:absolute; left:-4px; top:0; width:70px; height:28px; background:#345}
      article:not(:first-child)::before, article:not(:last-child)::after {content:'';
        position:absolute; top:50%; transform:translateY(-50%); height:8px; width:8px;
        border:1px solid #666; border-radius:50%; background:#234}
      article::before {left:-4px} article::after {right:-4px}
      .wire {height:2px; background:#864}
      .wire::before {content:''; display:block; height:100%; background:#0f0; scale:1; opacity:.65}
      .wire:nth-child(4)::before {scale:.5 1; transform-origin:left}
      footer {position:relative; width:220px; height:20px; background:#fff}
      footer::before {content:''; position:absolute; inset:0 0 auto; height:4px;
        background:#123; scale:.8 1; transform-origin:left}
    </style>
    <section><article><span class="art"><i></i></span></article><div class="wire"></div><article></article><div class="wire"></div><article></article></section>
    <footer></footer>
  `

function sample(image: RGBAImage, x: number, y: number) {
  const index = (y * 2 * image.width + x * 2) * 4
  return Array.from(image.data.subarray(index, index + 4))
}

async function expectGridPaint(
  page: Page,
  graph: ReturnType<typeof extractedPageToGraph>['graph'],
  gridId: string,
  footerId: string
) {
  const codec = createCanvasKitRasterCodec(await initCanvasKit())
  const expectPaint = async (selector: string, id: string, points: [number, number][]) => {
    const canvas = await headlessRenderNodes(graph, graph.getPages()[0].id, [id], { scale: 2 })
    const observed = codec.decode(await page.locator(selector).screenshot())
    const imported = canvas && codec.decode(canvas)
    if (!observed || !imported) throw new Error('Could not read browser or editor pixels')
    for (const [x, y] of points) {
      const expected = sample(observed, x, y)
      const actual = sample(imported, x, y)
      expect(
        Math.max(...actual.map((channel, index) => Math.abs(channel - expected[index])))
      ).toBeLessThanOrEqual(2)
    }
  }
  await expectPaint('section', gridId, [
    [61, 30],
    [71, 30],
    [79, 30],
    [141, 30],
    [158, 30]
  ])
  await expectPaint('footer', footerId, [
    [50, 1],
    [50, 8],
    [205, 1]
  ])
}

test('preserves escaped circular details, intervening rules, and a footer rule as editable paint', async ({
  page
}) => {
  const extraction = await readFixture(page, gridMarkup)
  const { graph } = extractedPageToGraph(extraction)
  const nodes = [...graph.getAllNodes()]
  const grid = nodes.find((node) => node.name === 'section')
  const footer = nodes.find((node) => node.name === 'footer')
  if (!grid || !footer) throw new Error('Missing editable frame')
  const gridLayers = graph.getChildren(grid.id)
  expect(gridLayers.map((node) => node.name)).toEqual([
    'article',
    'div',
    'article',
    'div',
    'article',
    '::after',
    '::before',
    '::before',
    '::after',
    '::before',
    '::before'
  ])
  expect(
    gridLayers
      .slice(5)
      .map(({ x, y, width, height, cornerRadius }) => [x, y, width, height, cornerRadius])
  ).toEqual([
    [53, 25, 10, 10, 5],
    [60, 29, 20, 2, 0],
    [77, 25, 10, 10, 5],
    [133, 25, 10, 10, 5],
    [140, 29, 10, 2, 0],
    [157, 25, 10, 10, 5]
  ])
  expect(graph.getChildren(footer.id)).toMatchObject([{ name: '::before', width: 176, height: 4 }])

  await expectGridPaint(page, graph, grid.id, footer.id)
})

test('refuses escaped decorations over content with an unknown paint order', async ({ page }) => {
  await expect(
    readFixture(
      page,
      `
    <style>
      main {display:grid; grid-template-columns:80px 80px}
      article {position:relative; height:40px}
      article::after {content:''; position:absolute; right:-5px; top:15px;
        width:10px; height:10px; border-radius:50%; background:#123}
      aside {background:#abc}
    </style><main><article></article><aside>Foreground content</aside></main>
  `
    )
  ).rejects.toThrow(/Generated ::after content is not supported yet/)
})

async function expectRingPaint(
  page: Page,
  { graph, root }: ReturnType<typeof extractedPageToGraph>
) {
  const codec = createCanvasKitRasterCodec(await initCanvasKit())
  const png = await headlessRenderNodes(graph, graph.getPages()[0].id, [root.id], { scale: 2 })
  const source = codec.decode(await page.screenshot())
  const imported = png && codec.decode(png)
  if (!source || !imported) throw new Error('Could not read browser or editor pixels')
  expect(sample(source, 137, 52)).toEqual([255, 0, 85, 255])
  expect(sample(source, 205, 51)).toEqual([255, 255, 255, 255])
  for (const [x, y] of [
    [137, 52],
    [154, 35],
    [197, 59],
    [205, 51],
    [166, 70]
  ]) {
    const expected = sample(source, x, y)
    const actual = sample(imported, x, y)
    expect(
      Math.max(...actual.map((channel, index) => Math.abs(channel - expected[index])))
    ).toBeLessThanOrEqual(2)
  }
}

test('keeps a scaled isolated ring behind foreground layers and inside the outer clip', async ({
  page
}) => {
  const extraction = await readFixture(
    page,
    `
    <style>
      body {margin:0; background:white}
      section {background:#ff0; width:200px; height:140px; overflow:clip}
      main {position:relative; isolation:isolate; width:200px; height:140px}
      main > div {position:absolute; right:-25px; top:50%; box-sizing:border-box;
        border:4px solid black; width:140px; aspect-ratio:1;
        transform:translateY(-50%); scale:.8; translate:10px; z-index:-1; border-radius:50%}
      main > div::before, main > div::after {position:absolute; inset:12%; border-radius:50%;
        background:#046f36; content:''}
      main > div::after {inset:28%; background:#ff0}
      span {position:absolute; left:125px; width:28px; top:35px; height:25px; background:#f05}
    </style><section><main><span></span><div></div></main></section>
  `
  )
  const imported = extractedPageToGraph(extraction)
  const { graph } = imported
  const layers = [...graph.getAllNodes()]
  const clip = layers.find((node) => node.name === 'section')
  const isolated = layers.find((node) => node.name === 'main')
  if (!clip || !isolated) throw new Error('Missing isolated editable circle')
  expect(clip.clipsContent).toBe(true)
  expect(isolated.clipsContent).toBe(false)
  const [ring, foreground] = graph.getChildren(isolated.id)
  expect(foreground.name).toBe('span')
  expect(ring).toMatchObject({
    name: 'div',
    x: 109,
    y: 28,
    width: 112,
    height: 112,
    cornerRadius: 56,
    strokes: [{ weight: 3.2 }]
  })
  expect(graph.getChildren(ring.id).map((node) => node.name)).toEqual(['::before', '::after'])
  expect(graph.getChildren(ring.id).map((node) => Math.round(node.width))).toEqual([80, 46])

  await expectRingPaint(page, imported)
})

test('refuses negative circles without the tested isolation or transform', async ({ page }) => {
  await expect(
    readFixture(
      page,
      `
    <style>
      section {background:#ff0; width:200px; height:140px; overflow:clip}
      main {position:relative; width:200px; height:140px}
      .isolated {isolation:isolate}
      main > div {position:absolute; box-sizing:border-box; border:4px solid black;
        width:140px; aspect-ratio:1; z-index:-1; border-radius:50%}
      .isolated > div {transform:rotate(15deg)}
      main > div::before, main > div::after {position:absolute; inset:12%; border-radius:50%;
        background:#046f36; content:''}
      main > div::after {inset:28%; background:#ff0}
    </style>
    <section><main><div></div></main></section>
    <section><main class="isolated"><div></div></main></section>
  `
    )
  ).rejects.toThrow(/stacking order.*\n.*corner radii.*\n.*transform.*\n.*stacking order/)
})

test('keeps the relative ring in its measured grid row behind foreground layers', async ({
  page
}) => {
  const extraction = await readFixture(
    page,
    `
    <style>
      body {margin:0}
      section {width:200px; height:160px; overflow:clip}
      main {display:grid; position:relative; isolation:isolate; grid-template-rows:40px 120px}
      main > div {position:relative; box-sizing:border-box; width:120px; aspect-ratio:1;
        justify-self:end; margin-right:10px; z-index:-1; border:4px solid black; border-radius:50%}
      main > div::before, main > div::after {position:absolute; inset:12%; border-radius:50%;
        background:#046f36; content:''}
      main > div::after {inset:28%; background:#ff0}
    </style><section><main><p>Foreground heading</p><div></div></main></section>
  `
  )
  const { graph } = extractedPageToGraph(extraction)
  const parent = [...graph.getAllNodes()].find((node) => node.name === 'main')
  if (!parent) throw new Error('Missing isolated editable frame')
  const [ring, heading] = graph.getChildren(parent.id)
  expect(heading.name).toBe('p')
  expect(ring).toMatchObject({
    name: 'div',
    x: 70,
    y: 40,
    width: 120,
    height: 120,
    cornerRadius: 60
  })
  expect(graph.getChildren(ring.id).map((node) => node.name)).toEqual(['::before', '::after'])
})
