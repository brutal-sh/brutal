import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import type { Page } from '@playwright/test'
import { toUint8Array } from 'js-base64'

import { extractedPageToGraph } from '@/app/browser-preview/dom/convert'
import { validateExtractedPage } from '@/app/browser-preview/dom/schema'

import { expect, test } from '#tests/e2e/fixtures'
import { repoPath } from '#tests/helpers/paths'

const extractor = await readFile(repoPath('desktop/src/network/browser/extract.js'), 'utf8')

async function readFixture(page: Page, body: string) {
  const route = '/editable-visibility-fixture'
  await page.route(`**${route}`, (request) =>
    request.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><title>Visibility fixture</title>
      <style>summary{display:block}iframe{width:60px;height:30px}</style>${body}`
    })
  )
  await page.goto(route)
  const requestId = randomUUID()
  const raw: unknown = await page.evaluate(`(${extractor})(${JSON.stringify(requestId)})`)
  return validateExtractedPage(raw, requestId, page.url())
}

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
      h1::before { content:'Fully clipped generated text'; position:absolute; clip-path:inset(50%) }
      .forced::details-content { content-visibility:visible }
      .skipped { content-visibility:hidden; width:160px; height:60px; background:#14283c }
      .skipped::before { content:'Hidden before text' }
    </style>
    <a class="clipped">Skip this painted result</a>
    <div class="collapsed-axis"><iframe src="about:blank"></iframe></div>
    <h1>Editable heading</h1>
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

test('keeps diagnostics for visible clips and currently opened disclosure contents', async ({
  page
}) => {
  await expect(
    readFixture(
      page,
      `
    <div style="clip-path:inset(0px 49% 0px 49%)">Partially clipped image comparison</div>
    <details open><summary>Open menu</summary><iframe src="about:blank"></iframe></details>
    <img src="data:image/png;base64,broken" width="80" height="40">
  `
    )
  ).rejects.toThrow(
    /Unsupported clip-path.*\n.*Unsupported visible content: iframe.*\n.*The image is not loaded/
  )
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
  expect(result.nodes.filter((node) => node.tag === 'img')).toHaveLength(1)
  expect(result.nodes.find((node) => node.tag === 'img')?.image).toMatch(/^data:image\/png;base64,/)
  expect(requests).toEqual(['/lazy-import-responsive.svg'])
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
