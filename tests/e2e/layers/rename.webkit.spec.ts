import type { Page } from '@playwright/test'

import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'

const editor = useEditorSetup()

async function setReadOnly(page: Page, readOnly: boolean) {
  await page.evaluate((value) => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor store did not initialize')
    store.setReadOnly(value)
  }, readOnly)
}

test('read-only mode cancels an inline layer rename and blocks fresh attempts', async () => {
  const { page, canvas } = editor
  await page.keyboard.press('r')
  await canvas.drawRect(140, 180, 90, 60)
  await page.getByRole('tab', { name: 'Layers', exact: true }).click()

  const layers = page.getByRole('tabpanel', { name: 'Layers', exact: true })
  const row = layers.getByTestId('layers-item').filter({ hasText: 'Rectangle' })
  const input = layers.getByRole('textbox', { name: 'Layer name', exact: true })
  await row.dblclick()
  await expect(input).toBeFocused()
  await input.fill('Uncommitted rename')

  await setReadOnly(page, true)
  await expect(input).toHaveCount(0)
  await expect(row).toBeVisible()
  await row.dblclick()
  await expect(input).toHaveCount(0)
  await page.keyboard.press('Meta+r')
  await expect(input).toHaveCount(0)

  await setReadOnly(page, false)
  await row.dblclick()
  await expect(input).toBeFocused()
  await input.fill('Commit after editing resumes')
  await input.press('Enter')
  await expect(
    layers.getByTestId('layers-item').filter({ hasText: 'Commit after editing resumes' })
  ).toBeVisible()
})
