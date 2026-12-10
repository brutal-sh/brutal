import { randomUUID } from 'node:crypto'

import { control, installPicker } from '#tests/helpers/browser/picker'

import { expect, test } from '../fixtures'

test.beforeEach(installPicker)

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
