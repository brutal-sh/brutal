import type { Page } from '@playwright/test'

import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'
import { openAppMenu } from '#tests/helpers/menu'

const editor = useEditorSetupWithClear('/?test&no-rulers')

async function openChecks(page: Page) {
  const menu = await openAppMenu(page, 'View')
  await menu.getByRole('menuitem', { name: 'Design checks', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Lint' })
  const pageScope = panel.getByRole('button', { name: 'Page', exact: true })
  if ((await pageScope.getAttribute('aria-pressed')) !== 'true') await pageScope.click()
  return panel
}

function makeTextFixtures(page: Page, options: { count: number; contrast: boolean }) {
  return page.evaluate(({ count, contrast }) => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor is unavailable')
    const card = store.graph.createNode('FRAME', store.state.currentPageId, {
      name: 'Book page',
      x: 120,
      y: 120,
      width: 300,
      height: (count + 1) * 28,
      fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 }, visible: true, opacity: 1 }]
    })
    const level = contrast ? 0.54 : 0
    const ids = Array.from({ length: count }, (_, index) => {
      return store.graph.createNode('TEXT', card.id, {
        name: `Caption ${index + 1}`,
        x: 16,
        y: 8 + index * 28,
        width: 160,
        height: 24,
        text: 'Read the label',
        fontSize: contrast ? 16 : 11,
        fillStyleId: contrast && index === count - 1 ? 'linked-contrast-fill' : undefined,
        fills: [
          {
            type: 'SOLID',
            color: { r: level, g: level, b: level, a: 1 },
            visible: true,
            opacity: 1
          }
        ]
      }).id
    })
    store.clearSelection()
    store.requestRender()
    return ids
  }, options)
}

function textSizes(page: Page, ids: string[]) {
  return page.evaluate((list) => {
    const store = window.openPencil?.getStore?.()
    return list.map((id) => store?.graph.getNode(id)?.fontSize)
  }, ids)
}

function redChannels(page: Page, ids: string[]) {
  return page.evaluate((list) => {
    const store = window.openPencil?.getStore?.()
    return list.map((id) => store?.graph.getNode(id)?.fills[0]?.color.r)
  }, ids)
}

test('the text size fix is visible before hover and undo restores the warning', async () => {
  const ids = await makeTextFixtures(editor.page, { count: 1, contrast: false })
  await editor.page.keyboard.press('ControlOrMeta+k')
  const search = editor.page.getByRole('searchbox', { name: 'Search commands' })
  await search.fill('Design checks')
  await search.press('Enter')
  const panel = editor.page.getByRole('region', { name: 'Lint' })
  await expect(panel).toBeFocused()
  await expect(panel.getByText('Small text')).toBeVisible()
  const apply = panel.getByRole('button', { name: 'Fix text size to 12 px' })
  await expect(apply).toBeVisible()
  expect(await textSizes(editor.page, ids)).toEqual([11])
  for (let step = 0; step < 20; step++) {
    if (await apply.evaluate((button) => button === document.activeElement)) break
    await editor.page.keyboard.press('Tab')
  }
  await expect(apply).toBeFocused()
  await apply.press('Enter')
  await expect.poll(() => textSizes(editor.page, ids)).toEqual([12])
  await expect(panel.getByText('Small text')).toHaveCount(0)
  await expect(panel).toBeFocused()
  await editor.canvas.undo()
  await expect(panel.getByText('Small text')).toBeVisible()
  expect(await textSizes(editor.page, ids)).toEqual([11])
})

test('a checked subset fixes only those text sizes and reverses in one undo', async () => {
  const ids = await makeTextFixtures(editor.page, { count: 3, contrast: false })
  const panel = await openChecks(editor.page)
  const group = panel.locator('[data-rule-id="min-text-size"]')
  await group.getByRole('button', { name: 'Select findings' }).click()
  const first = group.getByRole('checkbox', { name: 'Select Caption 1' })
  await first.focus()
  await first.press('Space')
  await expect(first).toBeChecked()
  await group.getByRole('checkbox', { name: 'Select Caption 3' }).check()
  await expect(group.getByRole('status').getByText('2 selected', { exact: true })).toBeVisible()
  await group.getByRole('button', { name: 'Fix 2 selected' }).click()
  await expect.poll(() => textSizes(editor.page, ids)).toEqual([12, 11, 12])
  await editor.canvas.undo()
  await expect.poll(() => textSizes(editor.page, ids)).toEqual([11, 11, 11])
})

test('all contrast findings are counted and linked paint is reported and skipped', async () => {
  const ids = await makeTextFixtures(editor.page, { count: 12, contrast: true })
  const panel = await openChecks(editor.page)
  const group = panel.locator('[data-rule-id="color-contrast"]')
  await group.getByRole('button', { name: 'Select findings' }).click()
  await group.getByRole('button', { name: 'Select all 12' }).click()
  await expect(group.getByRole('status').getByText('12 selected', { exact: true })).toBeVisible()
  await expect(group.getByText('1 for manual review')).toBeVisible()
  await group.getByRole('button', { name: 'Fix 11 selected' }).click()
  await expect
    .poll(() => redChannels(editor.page, ids))
    .toEqual([...Array.from({ length: 11 }, () => 118 / 255), 0.54])
  const remaining = group.getByRole('button', { name: /Caption 12/ }).first()
  await expect(remaining).toBeVisible()
  await group.getByRole('button', { name: 'Select layer', exact: true }).click()
  await expect(remaining).toHaveAttribute('aria-current', 'true')
  await editor.canvas.undo()
  await expect
    .poll(() => redChannels(editor.page, ids))
    .toEqual(Array.from({ length: 12 }, () => 0.54))
})

test('selection is scoped to visible warnings and resets when the scope changes', async () => {
  const ids = await makeTextFixtures(editor.page, { count: 3, contrast: false })
  const panel = await openChecks(editor.page)
  const group = panel.locator('[data-rule-id="min-text-size"]')
  const selectFindings = group.getByRole('button', { name: 'Select findings' })
  await selectFindings.click()
  await group.getByRole('button', { name: 'Select all 3' }).click()
  await panel.getByRole('button', { name: /^Warnings:/ }).click()
  await expect(group).toHaveCount(0)
  await panel.getByRole('button', { name: /^Warnings:/ }).click()
  await expect(selectFindings).toBeVisible()
  await group.getByRole('button', { name: /Caption 2/ }).click()
  await panel.getByRole('button', { name: 'Selection', exact: true }).click()
  await selectFindings.click()
  await group.getByRole('button', { name: 'Select all 1' }).click()
  await group.getByRole('button', { name: 'Fix 1 selected' }).click()
  await expect.poll(() => textSizes(editor.page, ids)).toEqual([11, 12, 11])
})

test('Select all includes findings past the first page of rows', async () => {
  const ids = await makeTextFixtures(editor.page, { count: 52, contrast: false })
  const panel = await openChecks(editor.page)
  const group = panel.locator('[data-rule-id="min-text-size"]')
  await group.getByRole('button', { name: 'Select findings' }).click()
  await expect(group.getByRole('checkbox')).toHaveCount(50)
  await group.getByRole('button', { name: 'Select all 52' }).click()
  await expect(group.getByRole('status')).toContainText('Includes 2 rows under Show more')
  await group.getByRole('button', { name: 'Fix 52 selected' }).click()
  await expect.poll(() => textSizes(editor.page, ids)).toEqual(Array.from({ length: 52 }, () => 12))
  await editor.canvas.undo()
  await expect.poll(() => textSizes(editor.page, ids)).toEqual(Array.from({ length: 52 }, () => 11))
})
