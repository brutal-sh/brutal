import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import type { Page } from '@playwright/test'

import { validateExtractedPage } from '@/app/browser-preview/dom/schema'
import {
  validateBrowserPicker,
  type BrowserPickerAction
} from '@/app/browser-preview/picker/schema'

import { repoPath } from '#tests/helpers/paths'

import { expect, test } from '../fixtures'

const script = await readFile(repoPath('desktop/src/network/browser/picker.js'), 'utf8')
const extractScript = await readFile(repoPath('desktop/src/network/browser/extract.js'), 'utf8')
const fixture =
  '<!doctype html><style>body{margin:0}section{padding:20px}p,a{display:block;width:200px;height:50px;margin:0}</style><section id="parent"><p id="first" class="message">Selected paragraph</p><a id="second" href="#navigated">Other element</a><input type="password" value="excluded-password"></section>'

test.beforeEach(async ({ page }) => {
  await page.route('**/picker-fixture', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixture })
  )
  await page.goto('/picker-fixture')
  await page.addScriptTag({ content: script })
})

function control(page: Page, action: BrowserPickerAction, index?: number, dragToken?: string) {
  const requestId = randomUUID()
  return page
    .evaluate<unknown>(`controlPicker(${JSON.stringify({ action, requestId, index, dragToken })})`)
    .then((result) => validateBrowserPicker(result, requestId, page.url()))
}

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
