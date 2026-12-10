import { randomUUID } from 'node:crypto'

import type { Page } from '@playwright/test'

import { validateExtractedPage } from '@/app/browser-preview/dom/schema'

import { extractScript } from '#tests/helpers/browser/extract-script'
import { control, installPicker } from '#tests/helpers/browser/picker'

import { expect, test } from '../fixtures'

test.beforeEach(installPicker)

test('prepares only the selected video and refuses a changed poster', async ({ page }) => {
  await page.route('**/picker-video-*.svg', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>'
    })
  )
  await page.locator('section').evaluate((section) => {
    const selected = document.createElement('video')
    selected.id = 'selected-media'
    selected.width = 80
    selected.height = 40
    selected.poster = '/picker-video-selected.svg'
    const excluded = document.createElement('video')
    excluded.width = 100
    excluded.height = 60
    excluded.controls = true
    section.append(selected, excluded)
  })
  await control(page, 'start')
  await page.locator('#selected-media').click()
  expect((await control(page, 'read')).pick?.id).toBe('selected-media')

  const requestId = randomUUID()
  const run = (phase: string, id = requestId) =>
    page.evaluate<unknown>(
      `(${extractScript})(${JSON.stringify(id)},true,${JSON.stringify(phase)})`
    )
  expect(await run('prepare')).toMatchObject({ pendingImages: true })
  await expect.poll(() => run('status')).toMatchObject({ pendingImages: false })
  const extracted = validateExtractedPage(await run('finish'), requestId, page.url())
  expect(extracted.nodes).toMatchObject([
    { tag: 'video', box: { x: 0, y: 0, width: 80, height: 40 }, image: expect.any(String) }
  ])

  const newId = randomUUID()
  expect(await run('prepare', newId)).toMatchObject({ pendingImages: true })
  await page.locator('#selected-media').evaluate((video) => {
    video.setAttribute('poster', '/picker-video-changing.svg')
  })
  const changed = await run('finish', newId)
  expect(() => validateExtractedPage(changed, newId, page.url())).toThrow(
    /visible video pixels are unavailable/
  )
})

async function pickNestedHeading(page: Page) {
  await page.route('**/picker-frame-parent', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><style>body{margin:0}iframe{display:block;border:0;margin:10px 0 0 20px}</style><iframe src="/picker-frame-child"></iframe>'
    })
  )
  await page.route('**/picker-frame-child', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><style>body{margin:0}h2,p{margin:0}.target{width:128px;height:30px}</style>
        <h2 class="target" id="frame-heading">Frame heading</h2><p>Keep this sibling</p>`
    })
  )
  await control(page, 'start')
  await page.locator('section').evaluate((section) => {
    const frame = document.createElement('iframe')
    frame.title = 'Parent frame'
    frame.src = '/picker-frame-parent'
    frame.style.cssText = 'display:block;border:4px solid;width:340px;height:200px'
    section.append(frame)
  })
  const frame = page.frameLocator('iframe[title="Parent frame"]')
  const heading = frame.frameLocator('iframe').getByRole('heading', { name: 'Frame heading' })
  await expect(heading).toBeVisible()
  await heading.click()
  return { frame, heading }
}

test('picks an editable child in nested same-origin frames and clears it on navigation', async ({
  page
}) => {
  const { frame, heading } = await pickNestedHeading(page)

  const bounds = await heading.boundingBox()
  const picked = (await control(page, 'context')).pick
  expect(picked?.id).toBe('frame-heading')
  expect(picked?.box).toEqual(bounds)
  expect(picked?.path.map(({ tag }) => tag)).toEqual([
    'body',
    'section',
    'iframe',
    'body',
    'iframe',
    'body',
    'h2'
  ])
  const [outerSelector, innerSelector] = picked?.frameSelectors ?? []
  if (!outerSelector || !innerSelector || !picked?.selector)
    throw new Error('The framed selection has no usable reference')
  expect(picked.frameSelectors).toHaveLength(2)
  await expect(
    page.frameLocator(outerSelector).frameLocator(innerSelector).locator(picked.selector)
  ).toHaveText('Frame heading')
  await page.keyboard.press('ArrowRight')
  expect((await control(page, 'read')).pick?.tag).toBe('p')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  expect((await control(page, 'read')).action).toBe('import')

  const requestId = randomUUID()
  const extracted = validateExtractedPage(
    await page.evaluate<unknown>(`(${extractScript})(${JSON.stringify(requestId)}, true)`),
    requestId,
    page.url()
  )
  expect(extracted.nodes[0]?.box).toEqual({ x: 0, y: 0, width: 128, height: 30 })
  expect(extracted.nodes.flatMap(({ text }) => text ?? [])).toEqual(['Frame heading'])
  await frame.locator('iframe').evaluate((nested) => nested.setAttribute('src', 'about:blank'))
  await expect.poll(async () => (await control(page, 'read')).pick).toBeNull()
})

test('keeps a native-style drag from a same-origin frame bound to its exact child', async ({
  page
}) => {
  await page.route('**/picker-frame-drag', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><div>Drag frame text</div><div>Ignore frame sibling</div>'
    })
  )
  await page.locator('section').evaluate((section) => {
    const frame = document.createElement('iframe')
    frame.src = '/picker-frame-drag'
    frame.title = 'Drag frame'
    section.append(frame)
    const drop = document.createElement('div')
    drop.id = 'frame-drop'
    drop.style.cssText = 'width:200px;height:90px'
    drop.addEventListener('dragover', (event) => {
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    })
    drop.addEventListener('drop', (event) => {
      event.preventDefault()
      drop.textContent = event.dataTransfer?.getData('text/plain') ?? ''
    })
    section.append(drop)
  })
  const source = page.frameLocator('iframe[title="Drag frame"]').getByText('Drag frame text')
  await expect(source).toBeVisible()
  const token = randomUUID()
  await control(page, 'start', undefined, token)
  const destination = page.locator('#frame-drop')
  await source.dragTo(destination)
  await expect(destination).toHaveText(`brutal-element:${token}`)
  expect((await control(page, 'context', undefined, randomUUID())).pick).toBeNull()
  const dragged = (await control(page, 'context', undefined, token)).pick
  const [frameSelector] = dragged?.frameSelectors ?? []
  if (!frameSelector || !dragged?.selector) throw new Error('The dragged element has no reference')
  await expect(page.frameLocator(frameSelector).locator(dragged.selector)).toHaveText(
    'Drag frame text'
  )
  const requestId = randomUUID()
  const response = await page.evaluate<unknown>(
    `(${extractScript})(${JSON.stringify(requestId)}, true, 'extract', location.href, false, ${JSON.stringify(token)})`
  )
  const extracted = validateExtractedPage(response, requestId, page.url())
  expect(extracted.nodes.flatMap(({ text }) => text ?? [])).toEqual(['Drag frame text'])
})
