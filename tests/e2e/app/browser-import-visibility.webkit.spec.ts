import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import type { Page } from '@playwright/test'
import { toUint8Array } from 'js-base64'

import {
  createCanvasKitRasterCodec,
  headlessRenderNodes,
  initCanvasKit
} from '@open-pencil/core/io/formats/raster'
import type { RGBAImage } from '@open-pencil/core/io/formats/raster'
import { getNodeWorldBounds } from '@open-pencil/scene-graph/coordinate'

import { extractedPageToGraph } from '@/app/browser-preview/dom/convert'
import type { browserImportTarget as placeBrowserImport } from '@/app/browser-preview/dom/placement'
import { validateExtractedPage } from '@/app/browser-preview/dom/schema'

import { expect, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'
import { mockOfficialCloudDiscovery } from '#tests/helpers/cloud/discovery'
import { repoPath } from '#tests/helpers/paths'

const extractor = await readFile(repoPath('desktop/src/network/browser/extract.js'), 'utf8')

async function readFixture(page: Page, body: string, macOS = false) {
  const route = '/editable-visibility-fixture'
  await page.route(`**${route}`, (request) =>
    request.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><title>Visibility fixture</title>
      <style>summary{display:block}iframe{width:60px;height:30px}</style>${body}`
    })
  )
  await page.goto(route)
  return readCurrentPage(page, macOS)
}

async function readCurrentPage(page: Page, macOS = false) {
  const requestId = randomUUID()
  const raw: unknown = await page.evaluate(
    `(${extractor})(${JSON.stringify(requestId)}, false, 'extract', location.href, ${macOS})`
  )
  return validateExtractedPage(raw, requestId, page.url())
}

async function readPreparedPage(page: Page) {
  const requestId = randomUUID()
  const run = (phase: string) =>
    page.evaluate<unknown>(
      `(${extractor})(${JSON.stringify(requestId)},false,${JSON.stringify(phase)},${JSON.stringify(page.url())})`
    )
  const prepared = await run('prepare')
  if (typeof prepared === 'object' && prepared && 'pendingImages' in prepared) {
    await expect.poll(() => run('status')).toMatchObject({ pendingImages: false })
    return validateExtractedPage(await run('finish'), requestId, page.url())
  }
  return validateExtractedPage(prepared, requestId, page.url())
}

test('preserves the propagated body color below a short page in editable import', async ({
  page
}) => {
  const result = await readFixture(
    page,
    '<style>body{margin:0;background:#234b6b}</style><main>Compact import QA</main>'
  )
  expect(result.background).toBe('rgb(35, 75, 107)')
  const body = result.nodes.find(({ tag }) => tag === 'body')
  expect(body?.style['background-color']).toBe('rgba(0, 0, 0, 0)')
  expect(body?.box.height).toBeLessThan(result.height)
  const { graph, root } = extractedPageToGraph(result)
  const codec = createCanvasKitRasterCodec(await initCanvasKit())
  const bytes = await headlessRenderNodes(graph, graph.getPages()[0].id, [root.id], { scale: 1 })
  const imported = bytes && codec.decode(bytes)
  if (!imported) throw new Error('Could not read the imported page pixels')
  const index = ((imported.height - 4) * imported.width + 4) * 4
  expect(Array.from(imported.data.subarray(index, index + 4))).toEqual([35, 75, 107, 255])
})

test('keeps independent root and body paint when body color does not propagate', async ({
  page
}) => {
  const translucentBody = 'body{margin:0;background:rgba(35,75,107,.5)}'
  for (const [css, background] of [
    ['html{background:#242136}', 'rgb(36, 33, 54)'],
    ['body{contain:paint}', 'rgb(255, 255, 255)']
  ]) {
    const result = await readFixture(
      page,
      `<style>${translucentBody}${css}</style><main>Page</main>`
    )
    expect(result.background).toBe(background)
    expect(result.nodes.find(({ tag }) => tag === 'body')?.style['background-color']).toBe(
      'rgba(35, 75, 107, 0.5)'
    )
  }
  const result = await readFixture(page, `<style>${translucentBody}</style><main>Page</main>`)
  expect(result.background).toBe('rgba(35, 75, 107, 0.5)')
  expect(result.nodes.find(({ tag }) => tag === 'body')?.style['background-color']).toBe(
    'rgba(0, 0, 0, 0)'
  )
})

test('imports what browsers paint when disclosure content and accessibility text are hidden', async ({
  page
}) => {
  const result = await readFixture(
    page,
    `
    <style>
      .clipped { position:absolute; width:1px; height:1px; clip-path:inset(50%) }
      .collapsed-axis { clip-path:inset(75% 0px 40% 0px) }
      .nav::after { content:'Hidden generated text'; display:none }
      .spacer::before { content:''; position:static; display:inline-block; width:24px;
        height:12px; border:2px solid transparent; clip-path:none; transform:rotate(15deg) }
      h1::before { content:'Fully clipped generated text'; position:absolute; clip-path:inset(50%) }
      .forced::details-content { content-visibility:visible }
      .skipped { content-visibility:hidden; width:160px; height:60px; background:#14283c }
      .skipped::before { content:'Hidden before text' }
    </style>
    <a class="clipped">Skip this painted result</a>
    <div class="collapsed-axis"><iframe src="about:blank"></iframe></div>
    <h1 class="spacer">Editable heading</h1>
    <details>
      <summary class="nav">Closed menu</summary>
      <div style="position:absolute;z-index:8">
        <img src="data:image/png;base64,broken" width="80" height="40">
        <p>Hidden menu items</p>
      </div>
    </details>
    <details open><summary>Open menu</summary><p>Open menu items</p></details>
    <details class="forced"><summary>Painted menu</summary><p>Painted menu items</p></details>
    <aside class="skipped"><iframe src="about:blank"></iframe><p>Hidden descendants</p></aside>
    <img class="skipped" src="data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20width=%2716%27%20height=%2716%27%3E%3Crect%20width=%2716%27%20height=%2716%27/%3E%3C/svg%3E" alt="Hidden image pixels">
  `
  )
  const visibleText = [
    'Editable heading',
    'Closed menu',
    'Open menu',
    'Open menu items',
    'Painted menu',
    'Painted menu items'
  ]
  expect(result.nodes.flatMap(({ text }) => (text?.trim() ? [text.trim()] : []))).toEqual(
    visibleText
  )
  expect(result.nodes.some((node) => node.tag === 'iframe')).toBe(false)
  expect(result.nodes.some((node) => node.tag === '::before')).toBe(false)
  const heading = result.nodes.find((node) => node.tag === 'h1')
  const headingText = result.nodes.find((node) => node.text === 'Editable heading')
  expect(heading && headingText && headingText.box.x - heading.box.x).toBe(28)
  const skippedBox = {
    box: { width: 160, height: 60 },
    style: { 'background-color': 'rgb(20, 40, 60)' }
  }
  expect(result.nodes.find((node) => node.tag === 'aside')).toMatchObject(skippedBox)
  const hiddenImage = result.nodes.find((node) => node.tag === 'img')
  expect(hiddenImage).toMatchObject(skippedBox)
  expect(hiddenImage?.image).toBeUndefined()

  const { graph } = extractedPageToGraph(result)
  const textLayers = [...graph.getAllNodes()].filter((node) => node.type === 'TEXT')
  expect(textLayers.map((node) => node.text?.trim())).toEqual(visibleText)
})

test('imports editable text and paint from the composed open shadow tree', async ({ page }) => {
  const snapshot = await readFixture(
    page,
    `
      <style>body{margin:0}qa-card{display:block;width:360px;background:#193453;color:white}</style>
      <qa-card>Assigned plain text<span slot="subheading">Assigned heading</span>
        <span slot="absent">Unassigned content</span>
      </qa-card>
      <script>
        const card = document.querySelector('qa-card').attachShadow({mode:'open'});
        card.innerHTML = '<header style="margin:0;padding:16px"><h1 style="margin:0">Shadow headline</h1>' +
          '<slot name="subheading">Unused fallback</slot><div><slot></slot></div>' +
          '<div><slot name="missing">Rendered fallback</slot></div></header>' +
          '<div style="display:none">Hidden shadow content</div>';
      </script>
    `
  )
  const host = snapshot.nodes.find(({ tag }) => tag === 'qa-card')
  expect(host).toMatchObject({
    box: { x: 0, width: 360 },
    style: { 'background-color': 'rgb(25, 52, 83)' }
  })
  expect(snapshot.nodes.find(({ tag }) => tag === 'header')?.parentId).toBe(host?.id)
  const { graph } = extractedPageToGraph(snapshot)
  expect(
    [...graph.getAllNodes()].filter(({ type }) => type === 'TEXT').map(({ text }) => text.trim())
  ).toEqual(['Shadow headline', 'Assigned heading', 'Assigned plain text', 'Rendered fallback'])
})

test('imports same-origin frame text, paint and geometry as editable layers', async ({ page }) => {
  await page.route('**/editable-frame-child', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><style>
        body{margin:0;background:#234b6b}
        h1{margin:0;padding:16px;color:white;font:700 24px sans-serif}
        </style><h1>Editable frame heading</h1>`
    })
  )
  const snapshot = await readFixture(
    page,
    `<style>body{margin:0}iframe{display:block;width:272px;height:144px;margin:32px 0 0 40px;
      border:4px solid #ba5123}</style>
      <iframe src="/editable-frame-child" title="Local preview"></iframe>`
  )
  const viewport = snapshot.nodes.find(({ tag }) => tag === 'iframe viewport')
  expect(viewport).toMatchObject({
    box: { x: 44, y: 36, width: 272, height: 144 },
    style: { 'background-color': 'rgb(35, 75, 107)', overflow: 'hidden' }
  })
  const { graph, root } = extractedPageToGraph(snapshot)
  const nodes = [...graph.getAllNodes()]
  expect(nodes.find(({ name }) => name === 'iframe viewport')?.clipsContent).toBe(true)
  expect(nodes.filter(({ type }) => type === 'TEXT').map(({ text }) => text)).toEqual([
    'Editable frame heading'
  ])
  const codec = createCanvasKitRasterCodec(await initCanvasKit())
  const bytes = await headlessRenderNodes(graph, graph.getPages()[0].id, [root.id], { scale: 1 })
  const imported = bytes && codec.decode(bytes)
  if (!imported) throw new Error('Could not read the imported page pixels')
  const border = (48 * imported.width + 41) * 4
  const background = (150 * imported.width + 50) * 4
  expect(Array.from(imported.data.subarray(border, border + 4))).toEqual([186, 81, 35, 255])
  expect(Array.from(imported.data.subarray(background, background + 4))).toEqual([35, 75, 107, 255])
})

test('diagnoses a visible cross-origin iframe without reading its document', async ({ page }) => {
  await page.route('http://frame-only.test/opaque', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Foreign content</h1>' })
  )
  await expect(
    readFixture(page, '<main>Local content</main><iframe src="http://frame-only.test/opaque"></iframe>')
  ).rejects.toThrow(/Unsupported visible content: iframe.*same-origin.*Screenshot/)
})

test('retains the macOS WebKit default face and explicit font family names', async ({ page }) => {
  const result = await readFixture(
    page,
    `<h1 lang="en">Default heading</h1>
    <p>Default paragraph</p>
    <p lang="ja">Japanese default</p>
    <p lang="zh-Hant">Traditional Han default</p>
    <p lang="zh-Hans">Simplified Han default</p>
    <p lang="ko">Korean default</p>
    <p style="font-family: 'Missing Named Test Face'">Explicit face</p>`,
    true
  )
  const { graph } = extractedPageToGraph(result)
  const text = [...graph.getAllNodes()].filter((node) => node.type === 'TEXT')
  expect(text.map((node) => [node.text, node.fontFamily, node.fontWeight])).toEqual([
    ['Default heading', 'Times', 700],
    ['Default paragraph', 'Times', 400],
    ['Japanese default', 'Hiragino Mincho ProN', 400],
    ['Traditional Han default', 'Songti TC', 400],
    ['Simplified Han default', 'Songti SC', 400],
    ['Korean default', 'AppleMyungjo', 400],
    ['Explicit face', 'Missing Named Test Face', 400]
  ])
})

test('keeps diagnostics for visible clips and currently opened disclosure contents', async ({
  page
}) => {
  await expect(
    readFixture(
      page,
      `
    <div style="clip-path:inset(0px 49% 0px 49%)">Partially clipped image comparison</div>
    <details open><summary>Open menu</summary><iframe src="about:blank"></iframe></details>
    <qa-opaque style="display:block;width:60px;height:30px"></qa-opaque>
    <script>document.querySelector('qa-opaque').attachShadow({mode:'closed'}).textContent='Opaque';</script>
    <img src="data:image/png;base64,broken" width="80" height="40">
  `
    )
  ).rejects.toThrow(
    /Unsupported clip-path.*\n.*Unsupported visible content: iframe.*\n.*Unsupported visible content: qa-opaque.*\n.*The image is not loaded/
  )
})

test('projects a measured browser line without rewrapping it in the editor', async ({ page }) => {
  const result = await readFixture(
    page,
    `<h1 style="width:450px">Keep the source.</h1>
    <p style="width:65px">Already wrapped in the browser</p>
    <p style="width:450px;text-align:center">Keep centered alignment</p>`
  )
  const { graph } = extractedPageToGraph(result)
  const textLayers = [...graph.getAllNodes()].filter((node) => node.type === 'TEXT')
  expect(textLayers.map(({ text, textAutoResize }) => [text, textAutoResize])).toEqual([
    ['Keep the source.', 'WIDTH_AND_HEIGHT'],
    ['Already wrapped in the browser', 'NONE'],
    ['Keep centered alignment', 'NONE']
  ])
})

test('imports positioned decorations as editable shapes at their painted bounds', async ({
  page
}) => {
  const extraction = await readFixture(
    page,
    `
    <style>
      article { position:relative; width:160px; height:100px; border:2px solid #111 }
      article::before, article::after { content:''; position:absolute; display:block }
      article::before { left:9px; top:7px; width:16px; height:16px;
        margin-left:3px; border:2px solid #153246; border-radius:50%; background:#d1f36b;
        transform:translate(4px, 2px) }
      article::after { right:12px; bottom:10px; width:14px; height:10px;
        padding:2px; background:#153246; border-radius:3px }
      p { position:absolute; top:44px; left:30px; margin:0 }
    </style>
    <article><p>Editable note</p></article>
  `
  )
  const { graph } = extractedPageToGraph(extraction)
  const shapes = [...graph.getAllNodes()]
  const circle = shapes.find((node) => node.name === '::before')
  const badge = shapes.find((node) => node.name === '::after')
  expect(circle).toMatchObject({
    type: 'FRAME',
    x: 18,
    y: 11,
    width: 20,
    height: 20,
    cornerRadius: 10,
    fills: [{ type: 'SOLID' }],
    strokes: [{ weight: 2 }]
  })
  expect(badge).toMatchObject({
    type: 'FRAME',
    x: 132,
    y: 78,
    width: 18,
    height: 14,
    cornerRadius: 3
  })
  expect(shapes.some((node) => node.type === 'TEXT' && node.text === 'Editable note')).toBe(true)
})

test('imports a single inline SVG logo as an editable filled path between text siblings', async ({
  page
}) => {
  const extracted = await readFixture(
    page,
    `<article style="font-family:Inter"><p>Before</p><svg width="48" height="32" viewBox="0 0 24 16">
      <path d="M 2 3 H 22 V 13 H 2 Z" fill="#265ac4" />
    </svg><p>After</p></article>`
  )
  const { graph } = extractedPageToGraph(extracted)
  const article = [...graph.getAllNodes()].find((node) => node.name === 'article')
  if (!article) throw new Error('Article is missing')
  const [before, logo, after] = graph.getChildren(article.id)
  expect([before?.name, logo?.name, after?.name]).toEqual(['p', 'svg', 'p'])
  if (!before || !logo || !after) throw new Error('Logo or adjacent text is missing')
  const textInside = (nodeId: string) =>
    graph.getChildren(nodeId).flatMap((node) => graph.getChildren(node.id).map((text) => text.text))
  expect(textInside(before.id)).toEqual(['Before'])
  expect(textInside(after.id)).toEqual(['After'])
  const measuredLogo = extracted.nodes.find((node) => node.tag === 'svg')
  const measuredArticle = extracted.nodes.find((node) => node.tag === 'article')
  if (!measuredLogo || !measuredArticle) throw new Error('Missing source geometry')
  expect(logo).toMatchObject({
    x: measuredLogo.box.x - measuredArticle.box.x,
    y: measuredLogo.box.y - measuredArticle.box.y,
    width: 48,
    height: 32,
    fills: []
  })
  const vector = graph.getChildren(logo.id)[0]
  expect(vector).toMatchObject({
    type: 'VECTOR',
    x: 4,
    y: 6,
    width: 40,
    height: 20,
    fills: [{ type: 'SOLID', color: { r: 38 / 255, g: 90 / 255, b: 196 / 255, a: 1 } }]
  })

  await mockOfficialCloudDiscovery(page)
  await page.goto('/?test')
  const canvas = new CanvasHelper(page)
  await canvas.waitForInit()
  await canvas.clearCanvas()

  await page.evaluate(
    async ({ extracted, modulePath }) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      store.graph.createNode('RECTANGLE', store.state.currentPageId, {
        name: 'Existing rectangle',
        width: 72,
        height: 36
      })
      const { browserImportTarget } = (await import(modulePath)) as {
        browserImportTarget: typeof placeBrowserImport
      }
      await browserImportTarget(store).place(extracted, () => true)
    },
    { extracted, modulePath: '/src/app/browser-preview/dom/placement.ts' }
  )

  const readCanvas = () =>
    page.evaluate(() => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      const layers = store.graph.getChildren(store.state.currentPageId)
      return {
        topLevel: layers.map((node) => node.name),
        vectorCount: [...store.graph.getAllNodes()].filter((node) => node.type === 'VECTOR').length
      }
    })
  const imported = { topLevel: ['Existing rectangle', 'Visibility fixture'], vectorCount: 1 }
  await expect.poll(readCanvas).toEqual(imported)
  await page.getByTestId('canvas-element').focus()
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(readCanvas).toEqual({ topLevel: ['Existing rectangle'], vectorCount: 0 })
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect.poll(readCanvas).toEqual(imported)
  canvas.assertNoErrors()
})

test('refuses inline SVG that depends on a gradient definition', async ({ page }) => {
  await expect(
    readFixture(
      page,
      `<svg width="48" height="32" viewBox="0 0 24 16">
        <defs><linearGradient id="logo-color">
          <stop stop-color="#265ac4" />
        </linearGradient></defs>
        <path d="M 2 3 H 22 V 13 H 2 Z" fill="url(#logo-color)" />
      </svg>`
    )
  ).rejects.toThrow('Unsupported visible content: svg.')
})

test('imports flex chevrons at the painted bounds of equivalent real elements', async ({
  page
}) => {
  const extraction = await readFixture(
    page,
    `
    <style>
      summary { display:flex; align-items:center; column-gap:8px; height:44px; width:200px;
        box-sizing:border-box; padding:2px 9px 4px; border:1px solid #231237;
        color:#231237; list-style:none; white-space:nowrap; font:16px system-ui }
      summary::-webkit-details-marker { display:none }
      summary:not(.control)::after, summary i { content:''; width:6px; height:6px;
        border:solid currentColor; border-width:0 1.5px 1.5px 0; margin-left:4px;
        transform:translateY(-2px) rotate(45deg) }
      details[open] summary::after, details[open] summary i {
        transform:translateY(2px) rotate(225deg) }
      details[open] summary::after, details[open] summary i { box-sizing:border-box }
    </style>
    <details><summary>Menu</summary></details>
    <details open><summary>Wider menu label</summary></details>
  `
  )
  const controls = await page.locator('summary').evaluateAll((owners) =>
    owners.map((owner) => {
      const control = document.createElement('i')
      owner.classList.add('control')
      owner.append(control)
      const bounds = control.getBoundingClientRect()
      const parent = owner.getBoundingClientRect()
      return {
        x: bounds.x - parent.x,
        y: bounds.y - parent.y,
        width: bounds.width,
        height: bounds.height,
        border: Number.parseFloat(getComputedStyle(control).borderRightWidth)
      }
    })
  )
  const { graph } = extractedPageToGraph(extraction)
  const chevrons = [...graph.getAllNodes()].filter((layer) => layer.name === '::after')
  expect(chevrons.map((layer) => layer.rotation)).toEqual([45, -135])
  for (const [index, layer] of chevrons.entries()) {
    const control = controls[index]
    expect(layer).toMatchObject({
      type: 'FRAME',
      independentStrokeWeights: true,
      borderTopWeight: 0,
      borderRightWeight: control.border,
      borderBottomWeight: control.border,
      borderLeftWeight: 0
    })
    const painted = getNodeWorldBounds(layer)
    for (const key of ['x', 'y', 'width', 'height'] as const)
      expect(Math.abs(painted[key] - control[key])).toBeLessThan(0.04)
  }
})

test('refuses flex chevrons with other transforms or item layouts', async ({ page }) => {
  await expect(
    readFixture(
      page,
      `
      <style>
        summary { display:flex; align-items:center; column-gap:8px; height:44px;
          list-style:none; white-space:nowrap; }
        summary::after { content:''; width:6px; height:6px; margin-left:4px;
          border:solid; border-width:0 1px 1px 0; transform:translateY(-2px) rotate(45deg); }
        .skew::after { transform:skewX(45deg) }
        .pivot::after { transform-origin:0 0 }
        .wrapping { flex-wrap:wrap }
      </style>
      <details><summary class="skew">Skewed</summary></details>
      <details><summary class="pivot">Pivoted</summary></details>
      <details><summary class="wrapping">Wrapping</summary></details>
    `
    )
  ).rejects.toThrow(/Generated ::after.*\n.*Generated ::after.*\n.*Generated ::after/)
})

test('refuses generated text and rotated or overlapping decorations it cannot preserve', async ({
  page
}) => {
  await expect(
    readFixture(
      page,
      `
    <style>
      article { position:relative; width:160px; height:100px }
      article::before, article::after { position:absolute; display:block; top:10px; left:10px;
        width:40px; height:40px; background:#153246 }
      .rotated::before { content:''; transform:rotate(45deg) }
      .text::after { content:'Generated text' }
      .overlap::before { content:'' }
      .overlap span { display:block; position:absolute; top:10px; left:10px; width:40px; height:40px }
    </style>
    <article class="rotated"></article>
    <article class="text"></article>
    <article class="overlap"><span>Overlap</span></article>
  `
    )
  ).rejects.toThrow(/Generated ::before.*\n.*Generated ::after.*\n.*Generated ::before/)
})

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

test('loads deferred images without scrolling or requesting images in a closed menu', async ({
  page
}) => {
  const requests: string[] = []
  await page.route('**/lazy-import-*.svg', async (route) => {
    requests.push(new URL(route.request().url()).pathname)
    await route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16"/></svg>'
    })
  })
  await page.route('**/lazy-import-fixture', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><style>summary{display:block}</style><h1>Editable heading</h1>
      <div style="height:6500px"></div>
      <picture>
        <source media="(min-width: 1px)" srcset="/lazy-import-responsive.svg">
        <img id="lazy-asset" loading="LAZY" src="/lazy-import-fallback.svg" width="80" height="60">
      </picture>
      <qa-media style="display:block;width:80px"></qa-media>
      <script>document.querySelector('qa-media').attachShadow({mode:'open'}).innerHTML =
        '<img loading="lazy" src="/lazy-import-shadow.svg" width="80" height="60">';</script>
      <details><summary>Closed menu</summary>
        <img loading="lazy" src="/lazy-import-hidden.svg" width="80" height="60">
      </details>`
    })
  )
  await page.goto('/lazy-import-fixture')
  const requestId = randomUUID()
  const run = (phase: string, id = requestId) =>
    page.evaluate<unknown>(
      `(${extractor})(${JSON.stringify(id)},false,${JSON.stringify(phase)},${JSON.stringify(page.url())})`
    )

  expect(requests).toEqual([])
  expect(await run('prepare')).toMatchObject({ pendingImages: true })
  expect(await run('status', randomUUID())).toMatchObject({ error: expect.any(String) })
  await expect.poll(() => run('status')).toMatchObject({ pendingImages: false })
  const result = validateExtractedPage(await run('finish'), requestId, page.url())
  const importedImages = result.nodes.filter(({ tag }) => tag === 'img')
  expect(importedImages).toHaveLength(2)
  for (const { image } of importedImages) expect(image).toMatch(/^data:image\/png;base64,/)
  expect(requests.toSorted()).toEqual(['/lazy-import-responsive.svg', '/lazy-import-shadow.svg'])
  await expect(page.locator('#lazy-asset')).toHaveAttribute('loading', 'LAZY')
  expect(await page.evaluate(() => scrollY)).toBe(0)
})

test('fits an oversized image bitmap within the limit while keeping its editable layer size', async ({
  page
}) => {
  const extraction = await readFixture(
    page,
    `<img width="2400" height="1200" style="object-fit:contain"
      src="data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20width=%2716%27%20height=%2716%27%3E%3Crect%20width=%2716%27%20height=%2716%27/%3E%3C/svg%3E">
    `
  )
  const image = extraction.nodes.find((node) => node.tag === 'img')
  expect(image?.box).toMatchObject({ width: 2400, height: 1200 })
  expect(image?.image).toMatch(/^data:image\/png;base64,/)
  const bmp = toUint8Array(image?.image?.split(',')[1] ?? '')
  const png = new DataView(bmp.buffer, bmp.byteOffset, bmp.byteLength)
  const width = png.getUint32(16)
  const height = png.getUint32(20)
  expect(width / height).toBeCloseTo(2, 2)
  expect(width * height).toBeLessThanOrEqual(4000000)
  expect(width).toBeGreaterThan(2400)
  const { graph } = extractedPageToGraph(extraction)
  const shape = [...graph.getAllNodes()].find((node) => node.name === 'img')
  expect(shape).toMatchObject({ width: 2400, height: 1200, fills: [{ type: 'IMAGE' }] })
})

test('imports a scaled idle video poster with its measured bounds and radii', async ({ page }) => {
  await page.route('**/video-poster.svg', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16"><rect width="32" height="16" fill="#f00"/></svg>'
    })
  )
  await page.route('**/video-poster-fixture', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><video preload="none" poster="/video-poster.svg" width="80" height="80"
        style="display:block; object-fit:contain; background:#00f; border-radius:12px; transform:scale(.75)">
        <source src="/unused-video.mp4" type="video/mp4"><a href="/unused-video.mp4">Video fallback</a>
      </video><p>Editable footer</p>`
    })
  )
  const mediaRequests: string[] = []
  await page.route('**/unused-video.mp4', async (route) => {
    mediaRequests.push(route.request().url())
    await route.abort()
  })
  await page.goto('/video-poster-fixture')
  const extraction = await readPreparedPage(page)
  const poster = extraction.nodes.find((node) => node.tag === 'video')
  expect(poster).toMatchObject({
    box: { width: 60, height: 60 },
    style: { 'border-top-left-radius': '9px' },
    image: expect.stringMatching(/^data:image\/png;base64,/)
  })
  expect(extraction.nodes.some((node) => node.text?.includes('Video fallback'))).toBe(false)
  expect(extraction.nodes.some((node) => node.text?.includes('Editable footer'))).toBe(true)
  const { graph } = extractedPageToGraph(extraction)
  const layer = [...graph.getAllNodes()].find((node) => node.name === 'video')
  expect(layer).toMatchObject({
    width: 60,
    height: 60,
    independentCorners: true,
    topLeftRadius: 9,
    topRightRadius: 9,
    bottomLeftRadius: 9,
    bottomRightRadius: 9,
    fills: [{ type: 'IMAGE' }]
  })
  const samples = await page.evaluate(async (url) => {
    const image = new Image()
    image.src = url ?? ''
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d')
    if (!context) throw new Error('No canvas context')
    context.drawImage(image, 0, 0)
    return [1, canvas.height / 2].map((y) => [
      ...context.getImageData(canvas.width / 2, y, 1, 1).data
    ])
  }, poster?.image)
  expect(samples).toEqual([
    [0, 0, 255, 255],
    [255, 0, 0, 255]
  ])
  expect(mediaRequests).toEqual([])
  expect(
    await page
      .locator('video')
      .evaluate((video: HTMLVideoElement) => [video.currentTime, video.paused])
  ).toEqual([0, true])
})

test('withholds editable import for unavailable, cross-origin, or browser-overlaid stills', async ({
  page
}) => {
  await page.route('**/blocked-video-poster.svg', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>'
    })
  )
  await page.route('**/video-unavailable-fixture', (route) => {
    const foreign = new URL('/blocked-video-poster.svg', route.request().url())
    foreign.hostname = '127.0.0.1'
    return route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><video width="80" height="40"></video>
        <video width="80" height="40" poster="${foreign.href}"></video>
        <video width="80" height="40" controls poster="/blocked-video-poster.svg"></video>
        <video width="80" height="40" poster="/bad-video-poster.svg"></video>
        <video width="80" height="40" style="transform:rotate(5deg)" poster="/blocked-video-poster.svg"></video>`
    })
  })
  await page.route('**/bad-video-poster.svg', (route) => route.fulfill({ status: 404 }))
  await page.goto('/video-unavailable-fixture')
  await expect(readPreparedPage(page)).rejects.toThrow(
    /Unsupported transform:[\s\S]*video pixels are unavailable[\s\S]*video pixels are unavailable[\s\S]*Browser video controls and captions[\s\S]*The image is not loaded/
  )
})

test('preserves escaped circular details, intervening rules, and a footer rule as editable paint', async ({
  page
}) => {
  const extraction = await readFixture(
    page,
    `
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
  )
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

  const codec = createCanvasKitRasterCodec(await initCanvasKit())
  const sample = (image: RGBAImage, x: number, y: number) => {
    const index = (y * 2 * image.width + x * 2) * 4
    return Array.from(image.data.subarray(index, index + 4))
  }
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
  await expectPaint('section', grid.id, [
    [61, 30],
    [71, 30],
    [79, 30],
    [141, 30],
    [158, 30]
  ])
  await expectPaint('footer', footer.id, [
    [50, 1],
    [50, 8],
    [205, 1]
  ])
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
  const { graph, root } = extractedPageToGraph(extraction)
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

  const codec = createCanvasKitRasterCodec(await initCanvasKit())
  const png = await headlessRenderNodes(graph, graph.getPages()[0].id, [root.id], { scale: 2 })
  const source = codec.decode(await page.screenshot())
  const imported = png && codec.decode(png)
  if (!source || !imported) throw new Error('Could not read browser or editor pixels')
  const sample = (image: RGBAImage, x: number, y: number) => {
    const index = (y * 2 * image.width + x * 2) * 4
    return Array.from(image.data.subarray(index, index + 4))
  }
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
