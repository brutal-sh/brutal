import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import type { Page } from '@playwright/test'
import { fromUint8Array } from 'js-base64'

import { validateExtractedPage } from '@/app/browser-preview/dom/schema'
import {
  validateBrowserPicker,
  type BrowserPickerAction
} from '@/app/browser-preview/picker/schema'

import { repoPath } from '#tests/helpers/paths'

import { expect, test } from '../fixtures'

const script = await readFile(repoPath('desktop/src/network/browser/picker.js'), 'utf8')
const layoutScript = await readFile(
  repoPath('desktop/src/network/browser/picker-layout.js'),
  'utf8'
)
const extractScript = await readFile(repoPath('desktop/src/network/browser/extract.js'), 'utf8')
const fixture =
  '<!doctype html><style>body{margin:0}section{padding:20px}p,a{display:block;width:200px;height:50px;margin:0}</style><section id="parent"><p id="first" class="message">Selected paragraph</p><a id="second" href="#navigated">Other element</a><input type="password" value="excluded-password"></section>'

test.beforeEach(async ({ page }) => {
  await page.route('**/picker-fixture', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixture })
  )
  await page.goto('/picker-fixture')
  await page.addScriptTag({ content: `${script}\n${layoutScript}` })
})

function control(
  page: Page,
  action: BrowserPickerAction | 'suspend' | 'resume',
  index?: number,
  dragToken?: string
) {
  const requestId = randomUUID()
  return page
    .evaluate<unknown>(
      `controlPicker(${JSON.stringify({ action, requestId, index, dragToken, keyboardExit: !dragToken })}, pickerLayoutGaps)`
    )
    .then((result) => validateBrowserPicker(result, requestId, page.url()))
}

async function overlayPixels(page: Page, y: number, xs = [25, 45, 54, 75]) {
  const screenshot = await page.screenshot({ scale: 'css' })
  return page.evaluate(
    async ({ pixels, y, xs }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${pixels}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Missing canvas context')
      context.drawImage(image, 0, 0)
      return xs.map((x) => Array.from(context.getImageData(x, y, 1, 1).data))
    },
    { pixels: fromUint8Array(screenshot), y, xs }
  )
}

test('marks each region of the selected box and keeps the original pixels available', async ({
  page
}) => {
  await page.addStyleTag({
    content: `body { height: 900px; background: white }
      #first { box-sizing: border-box; position: absolute; top: 100px; left: 16px;
        border: 8px solid white; margin: 0 0 0 24px; padding: 6px 12px 0 20px; color: white; }`
  })
  const y = 129
  const clean = await overlayPixels(page, y)
  await control(page, 'start')
  await page.locator('#first').click({ position: { x: 30, y: 5 } })
  const painted = await overlayPixels(page, y)
  expect(new Set(painted.map((pixel) => pixel.join(','))).size).toBe(4)
  expect(painted.every((pixel, index) => pixel.join(',') !== clean[index]?.join(','))).toBe(true)
  expect((await control(page, 'suspend')).pick?.id).toBe('first')
  expect(await overlayPixels(page, y)).toEqual(clean)
  await control(page, 'resume')
  await page.evaluate(() => scrollTo(0, 40))
  await page.mouse.move(70, y - 40)
  await expect.poll(() => overlayPixels(page, y - 40)).toEqual(painted)
  await page.keyboard.press('Escape')
  expect(await overlayPixels(page, y - 40)).toEqual(clean)
})

test('places padding values on their own edges and preserves them in a clipped viewport', async ({
  page
}) => {
  await page.setViewportSize({ width: 500, height: 360 })
  await page.addStyleTag({
    content: `#first { box-sizing: border-box; position: absolute; top: 150px; left: 150px;
      width: 210px; height: 160px; border: 4px solid black; padding: 18px 34px 26px 42px; }`
  })
  await page.evaluate(() => {
    const attach = Element.prototype.attachShadow
    Element.prototype.attachShadow = function (options) {
      if (!this.hasAttribute('data-open-pen-picker')) return attach.call(this, options)
      Element.prototype.attachShadow = attach
      return attach.call(this, { ...options, mode: 'open' })
    }
  })
  await control(page, 'start')
  await page.locator('#first').click()
  const overlay = page.locator('[data-open-pen-picker]')
  const badge = (value: string) => overlay.getByText(value, { exact: true })
  for (const [value, x, y] of [
    ['18', 255, 163],
    ['34', 339, 226],
    ['26', 255, 293],
    ['42', 175, 226]
  ] as const) {
    const box = await badge(value).boundingBox()
    if (!box) throw new Error(`Missing visible ${value} px badge`)
    expect([box.x + box.width / 2, box.y + box.height / 2]).toEqual([x, y])
  }

  await page.setViewportSize({ width: 270, height: 360 })
  await page.mouse.move(190, 210)
  await expect(badge('34')).toBeHidden()
  const summary = overlay.getByText('Padding 18 / 34 / 26 / 42 px', { exact: true })
  await expect(summary).toBeVisible()
  const summaryBox = await summary.boundingBox()
  if (!summaryBox) throw new Error('Missing compact padding summary')
  expect(summaryBox.x).toBeGreaterThanOrEqual(0)
  expect(summaryBox.x + summaryBox.width).toBeLessThanOrEqual(270)

  await page.setViewportSize({ width: 500, height: 360 })
  await page.addStyleTag({ content: '#first { padding-top: 0; padding-bottom: 17.5px; }' })
  await page.mouse.move(192, 212)
  await expect(badge('18')).toBeHidden()
  await expect(badge('17.5')).toBeVisible()
  await control(page, 'suspend')
  await expect(badge('17.5')).toBeHidden()
})

test('marks configured flex and grid gutters at their laid-out positions', async ({ page }) => {
  await page.addStyleTag({
    content: `#layout > div { box-sizing: border-box; position: absolute; left: 30px;
      width: 250px; height: 130px; border: 8px solid white; padding: 12px;
      background: white; align-items: start; }
      #flex { top: 80px; display: flex; column-gap: 23px; }
      #flex i { flex: 0 0 60px; height: 30px; }
      #flex i:first-child { margin-right: 6px; }
      #flex i:last-child { margin-left: 4px; }
      #grid { top: 280px; display: grid; grid-template: 30px 34px / 60px 70px;
        gap: 13px 27px; justify-items: center; }
      #grid i { width: 30px; height: 20px; }`
  })
  await page.locator('body').evaluate((body) => {
    body.insertAdjacentHTML(
      'beforeend',
      '<div id="layout"><div id="flex"><i></i><i></i></div>' +
        '<div id="grid"><i></i><i></i><i></i><i></i></div></div>'
    )
  })
  const isStriped = (pixels: number[][]) =>
    pixels.map(([red, green]) => (red ?? 0) - (green ?? 0) > 8)
  await control(page, 'start')
  await page.mouse.click(43, 99)
  expect((await control(page, 'read')).pick?.id).toBe('flex')
  expect(isStriped(await overlayPixels(page, 115, [105, 113, 121, 138, 150]))).toEqual([
    false,
    false,
    true,
    true,
    false
  ])

  await page.addStyleTag({ content: '#flex { justify-content: space-between; }' })
  await page.mouse.move(44, 99)
  expect(isStriped(await overlayPixels(page, 115, [105, 113, 121, 138, 150]))).toEqual([
    false,
    false,
    false,
    false,
    false
  ])

  await page.mouse.click(43, 299)
  expect((await control(page, 'read')).pick?.id).toBe('grid')
  expect(isStriped(await overlayPixels(page, 315, [105, 115, 131, 146]))).toEqual([
    false,
    true,
    true,
    false
  ])
  expect(isStriped(await overlayPixels(page, 336, [80, 145]))).toEqual([true, true])
  await control(page, 'suspend')
  expect(isStriped(await overlayPixels(page, 336, [80, 145]))).toEqual([false, false])
})

test('cancels a picked canvas element with its current drag token', async ({ page }) => {
  const dragToken = randomUUID()
  const cancelPicked = (token: string) =>
    page.evaluate<boolean>(
      `window.__openPenElementPicker?.cancelPickedDrag(${JSON.stringify(token)})`
    )
  await control(page, 'start', undefined, dragToken)
  expect(await cancelPicked(dragToken)).toBe(false)
  await page.getByText('Selected paragraph', { exact: true }).click()
  expect(await cancelPicked(randomUUID())).toBe(false)
  expect(await cancelPicked(dragToken)).toBe(true)
  await expect(page.locator('[data-open-pen-picker]')).toHaveCount(0)
  await page.getByRole('link', { name: 'Other element' }).click()
  expect(new URL(page.url()).hash).toBe('#navigated')
})

test('picks and repicks real elements while preventing the page action', async ({ page }) => {
  expect((await control(page, 'start')).picking).toBe(true)
  await page.getByText('Selected paragraph', { exact: true }).click()
  const selected = await control(page, 'read')
  expect(selected.picking).toBe(false)
  expect(selected.pick?.id).toBe('first')
  expect(selected.pick?.classes).toBe('message')
  expect(selected.pick?.box).toEqual({ x: 20, y: 20, width: 200, height: 50 })
  expect(selected.pick?.path.map((part) => part.tag)).toEqual(['body', 'section', 'p'])
  expect(JSON.stringify(selected)).not.toContain('excluded-password')
  await page.getByRole('link', { name: 'Other element' }).click()
  expect((await control(page, 'read')).pick?.id).toBe('second')
  expect(new URL(page.url()).hash).toBe('')
})

test('reads exact selectors on demand for sibling elements without IDs', async ({ page }) => {
  await page.locator('section').evaluate((section) => {
    for (const label of ['First choice', 'Second choice']) {
      const button = document.createElement('button')
      button.textContent = label
      section.append(button)
    }
  })
  await control(page, 'start')
  const first = page.getByRole('button', { name: 'First choice' })
  const second = page.getByRole('button', { name: 'Second choice' })
  await first.click()
  expect((await control(page, 'read')).pick?.selector).toBeUndefined()
  const firstSelection = (await control(page, 'context')).pick?.selector
  if (!firstSelection) throw new Error('First selector missing')
  await expect(page.locator(firstSelection)).toHaveText('First choice')

  await second.click()
  const secondSelection = (await control(page, 'context')).pick?.selector
  if (!secondSelection) throw new Error('Second selector missing')
  expect(secondSelection).not.toEqual(firstSelection)
  await expect(page.locator(secondSelection)).toHaveText('Second choice')

  await page.keyboard.press('Escape')
  expect((await control(page, 'context')).pick).toBeNull()
})

test('starts a picker selection using only the keyboard', async ({ page }) => {
  await control(page, 'start')
  await page.keyboard.press('ArrowDown')
  expect((await control(page, 'read')).pick?.tag).toBe('body')
  await page.keyboard.press('ArrowDown')
  expect((await control(page, 'read')).pick?.id).toBe('parent')
  await page.keyboard.press('ArrowDown')
  expect((await control(page, 'read')).pick?.id).toBe('first')
  await page.keyboard.press('Escape')
  expect((await control(page, 'read')).pick).toBeNull()
})

test('tabs out of the web preview without clearing its selected element', async ({ page }) => {
  await control(page, 'start')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Tab')
  const forward = await control(page, 'read')
  expect(forward.action).toBe('focus-styles')
  expect(forward.pick?.id).toBe('parent')
  expect((await control(page, 'read')).action).toBeNull()

  await page.keyboard.press('Shift+Tab')
  const backward = await control(page, 'read')
  expect(backward.action).toBe('focus-picker')
  expect(backward.pick?.id).toBe('parent')
})

test('navigates parents, remembered children and siblings and delivers keyboard actions once', async ({
  page
}) => {
  await control(page, 'start')
  await page.getByText('Selected paragraph', { exact: true }).click()
  await page.keyboard.press('ArrowUp')
  expect((await control(page, 'read')).pick?.id).toBe('parent')
  await page.keyboard.press('ArrowDown')
  expect((await control(page, 'read')).pick?.id).toBe('first')
  await page.keyboard.press('ArrowRight')
  expect((await control(page, 'read')).pick?.id).toBe('second')
  await page.keyboard.press('ArrowLeft')
  expect((await control(page, 'read')).pick?.id).toBe('first')
  await page.keyboard.press('Enter')
  expect((await control(page, 'read')).action).toBe('import')
  expect((await control(page, 'read')).action).toBeNull()
  await page.keyboard.press('Control+Enter')
  expect((await control(page, 'read')).action).toBe('capture')
  await page.keyboard.press('Escape')
  expect((await control(page, 'read')).pick).toBeNull()
  await page.getByRole('link', { name: 'Other element' }).click()
  expect(new URL(page.url()).hash).toBe('#navigated')
})

test('breadcrumb selection, disconnected targets and stopping retain page content and restore clicks', async ({
  page
}) => {
  await control(page, 'start')
  await page.getByText('Selected paragraph', { exact: true }).click()
  expect((await control(page, 'select', 1)).pick?.id).toBe('parent')
  await page.evaluate(() => document.getElementById('parent')?.remove())
  expect((await control(page, 'read')).pick).toBeNull()
  await control(page, 'stop')
  await expect(page.locator('[data-open-pen-picker]')).toHaveCount(0)
  expect((await control(page, 'read')).picking).toBe(false)
})

test('extracts only the selected subtree at its own origin and rejects a removed selection', async ({
  page
}) => {
  await control(page, 'start')
  await page.getByText('Selected paragraph', { exact: true }).click()
  const requestId = randomUUID()
  const response = await page.evaluate<unknown>(
    `(${extractScript})(${JSON.stringify(requestId)}, true)`
  )
  const extracted = validateExtractedPage(response, requestId, page.url())
  expect(extracted.width).toBe(200)
  expect(extracted.height).toBe(50)
  expect(extracted.nodes[0]?.box).toEqual({ x: 0, y: 0, width: 200, height: 50 })
  expect(extracted.nodes.filter((node) => node.type === 'text').map((node) => node.text)).toEqual([
    'Selected paragraph'
  ])
  expect(JSON.stringify(extracted)).not.toContain('excluded-password')
  await page.evaluate(() => document.getElementById('first')?.remove())
  const removed = await page.evaluate<unknown>(
    `(${extractScript})(${JSON.stringify(requestId)}, true)`
  )
  expect(() => validateExtractedPage(removed, requestId, page.url())).toThrow()
})

test('picks the visible shadow child and imports just that element', async ({ page }) => {
  await page.locator('section').evaluate((section) => {
    const host = document.createElement('qa-panel')
    host.innerHTML = '<p id="assigned" slot="detail">Assigned detail</p>'
    host.attachShadow({ mode: 'open' }).innerHTML =
      '<article><h2 id="headline">Shadow heading</h2><slot name="detail"></slot>' +
      '<p id="sibling">Other shadow content</p></article>'
    section.append(host)

    const opaque = document.createElement('opaque-panel')
    opaque.attachShadow({ mode: 'closed' }).innerHTML = '<p>Hidden original is visible here</p>'
    section.append(opaque)
  })
  await control(page, 'start')
  await page.getByRole('heading', { name: 'Shadow heading' }).click()
  const picked = (await control(page, 'context')).pick
  expect(picked?.id).toBe('headline')
  expect(picked?.path.map(({ tag }) => tag)).toEqual([
    'body',
    'section',
    'qa-panel',
    'article',
    'h2'
  ])
  expect(picked?.selector).toBeUndefined()

  const requestId = randomUUID()
  const response = await page.evaluate<unknown>(
    `(${extractScript})(${JSON.stringify(requestId)}, true)`
  )
  const extracted = validateExtractedPage(response, requestId, page.url())
  expect(extracted.nodes.filter(({ type }) => type === 'text').map(({ text }) => text)).toEqual([
    'Shadow heading'
  ])

  await page.keyboard.press('ArrowRight')
  const assigned = (await control(page, 'context')).pick
  expect(assigned?.id).toBe('assigned')
  if (!assigned?.selector) throw new Error('Assigned light-DOM element has no document selector')
  await expect(page.locator(assigned.selector)).toHaveText('Assigned detail')
  await page.keyboard.press('ArrowRight')
  expect((await control(page, 'read')).pick?.id).toBe('sibling')
  await page.keyboard.press('ArrowUp')
  expect((await control(page, 'read')).pick?.tag).toBe('article')
  await page.keyboard.press('ArrowUp')
  expect((await control(page, 'read')).pick?.tag).toBe('qa-panel')
  await page.keyboard.press('ArrowDown')
  expect((await control(page, 'read')).pick?.tag).toBe('article')

  await page.locator('opaque-panel').click()
  expect((await control(page, 'read')).pick?.tag).toBe('opaque-panel')
})

test('preserves the shadow child as the source of a trusted browser drag', async ({ page }) => {
  await page.locator('section').evaluate((section) => {
    const panel = document.createElement('qa-panel')
    panel.attachShadow({ mode: 'open' }).innerHTML =
      '<p>Drag this shadow paragraph</p><p>Keep this sibling on the page</p>'
    const destination = document.createElement('div')
    destination.id = 'destination'
    destination.style.cssText = 'height:100px;margin-top:24px'
    destination.addEventListener('dragover', (event) => {
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    })
    destination.addEventListener('drop', (event) => {
      event.preventDefault()
      destination.textContent = event.dataTransfer?.getData('text/plain') ?? ''
    })
    section.append(panel, destination)
  })
  const token = randomUUID()
  await control(page, 'start', undefined, token)
  const destination = page.locator('#destination')
  await page.getByText('Drag this shadow paragraph', { exact: true }).dragTo(destination)
  await expect(destination).toHaveText(`brutal-element:${token}`)

  const requestId = randomUUID()
  const response = await page.evaluate<unknown>(
    `(${extractScript})(${JSON.stringify(requestId)}, true, 'extract', location.href, false, ${JSON.stringify(token)})`
  )
  const extracted = validateExtractedPage(response, requestId, page.url())
  expect(extracted.nodes.filter(({ type }) => type === 'text').map(({ text }) => text)).toEqual([
    'Drag this shadow paragraph'
  ])
})

test('explicit page import ignores a live selection and expired selection import cannot fall back to the page', async ({
  page
}) => {
  await page.locator('input').evaluate((element) => element.remove())
  await control(page, 'start')
  await page.getByText('Selected paragraph', { exact: true }).click()
  const requestId = randomUUID()
  const full = await page.evaluate<unknown>(
    `(${extractScript})(${JSON.stringify(requestId)}, false)`
  )
  const extracted = validateExtractedPage(full, requestId, page.url())
  expect(extracted.nodes.filter((node) => node.type === 'text').map((node) => node.text)).toEqual([
    'Selected paragraph',
    'Other element'
  ])
  await control(page, 'stop')
  const expired = await page.evaluate<unknown>(
    `(${extractScript})(${JSON.stringify(requestId)}, true)`
  )
  expect(() => validateExtractedPage(expired, requestId, page.url())).toThrow()
})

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

test('picks an editable child in nested same-origin frames and clears it on navigation', async ({
  page
}) => {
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
