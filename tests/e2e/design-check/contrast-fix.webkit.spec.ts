import type { Page } from '@playwright/test'

import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'
import { openAppMenu } from '#tests/helpers/menu'

const editor = useEditorSetupWithClear('/?test&no-rulers')

function fixture(page: Page, shade: number) {
  return page.evaluate((grey) => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor is unavailable')
    const card = store.graph.createNode('FRAME', store.state.currentPageId, {
      name: 'Contrast card',
      x: 120,
      y: 120,
      width: 300,
      height: 180,
      fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 }, visible: true, opacity: 1 }]
    })
    const paint = {
      type: 'SOLID' as const,
      color: { r: grey, g: grey, b: grey, a: 1 },
      visible: true,
      opacity: 1
    }
    const text = store.graph.createNode('TEXT', card.id, {
      name: 'Caption',
      x: 16,
      y: 16,
      width: 160,
      height: 24,
      text: 'Low contrast caption',
      fontSize: 16,
      fills: [paint]
    })
    const linked = store.graph.createNode('TEXT', card.id, {
      name: 'Linked caption',
      x: 16,
      y: 70,
      width: 160,
      height: 24,
      text: 'Linked caption',
      fontSize: 16,
      fills: [paint],
      fillStyleId: 'existing-shared-caption-fill'
    })
    store.clearSelection()
    store.requestRender()
    return { text: text.id, linked: linked.id }
  }, shade)
}

for (const { ratio, shade } of [
  { ratio: '4.2', shade: 0.48433 },
  { ratio: '3.46', shade: 0.54025 }
]) {
  test(`preview and undo a contrast repair near ${ratio}:1`, async () => {
    const page = editor.page
    const ids = await fixture(page, shade)
    const menu = await openAppMenu(page, 'View')
    await menu.getByRole('menuitem', { name: 'Design checks', exact: true }).click()
    const panel = page.getByRole('region', { name: 'Lint' })
    await expect(panel.getByText('Low text contrast')).toBeVisible()
    const row = (id: string) =>
      panel.getByRole('listitem').filter({
        has: page.locator(`[data-node-id="${id}"]`)
      })
    const caption = row(ids.text)
    const linked = row(ids.linked)
    await expect(caption.locator('[data-contrast-sample]')).toBeVisible()
    await expect(caption).toContainText(`${ratio}:1`)
    await expect(caption.locator('[data-contrast-preview]')).toContainText('Proposed 4.54:1')
    await expect(caption.locator('[data-contrast-preview] span').first()).toHaveCSS(
      'color',
      'rgb(118, 118, 118)'
    )
    await expect(linked).toContainText('review its color variable or linked style')
    await expect(linked.getByRole('button', { name: /Apply contrast color/ })).toHaveCount(0)
    const apply = caption.getByRole('button', { name: 'Apply contrast color #767676' })
    await apply.focus()
    await apply.press('Enter')
    await expect(caption).toHaveCount(0)
    await expect(linked).toBeVisible()

    await editor.canvas.undo()
    await expect(caption.locator('[data-contrast-preview]')).toBeVisible()
    const original = await page.evaluate((id) => {
      return window.openPencil?.getStore?.().graph.getNode(id)?.fills[0]?.color.r
    }, ids.text)
    expect(original).toBe(shade)
  })
}
