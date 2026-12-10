import { randomUUID } from 'node:crypto'

import type { Page } from '@playwright/test'
import { toUint8Array } from 'js-base64'

import { extractedPageToGraph } from '@/app/browser-preview/dom/convert'
import { validateExtractedPage } from '@/app/browser-preview/dom/schema'

import { expect, test } from '#tests/e2e/fixtures'
import { readFixture, readPreparedPage } from '#tests/helpers/browser/extract-page'
import { extractScript as extractor } from '#tests/helpers/browser/extract-script'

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

async function loadPosterFixture(page: Page) {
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
  return mediaRequests
}

test('imports a scaled idle video poster with its measured bounds and radii', async ({ page }) => {
  const mediaRequests = await loadPosterFixture(page)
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
