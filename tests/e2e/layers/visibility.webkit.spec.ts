import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'

const editor = useEditorSetup()

test('a read-only layer keeps its visibility when the row or shortcut is used', async () => {
  const { page, canvas } = editor
  await page.keyboard.press('r')
  await canvas.drawRect(140, 180, 90, 60)
  await page.getByRole('tab', { name: 'Layers', exact: true }).click()

  const layers = page.getByRole('tabpanel', { name: 'Layers', exact: true })
  const row = layers.getByTestId('layers-item').filter({ hasText: 'Rectangle' })
  const hide = row.getByRole('button', { name: 'Hide', exact: true })
  await row.hover()
  await hide.click()
  await expect(row).toHaveAttribute('data-hidden', 'true')

  await row.click()
  await page.keyboard.press('Meta+Shift+h')
  await expect(row).not.toHaveAttribute('data-hidden', 'true')

  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor store did not initialize')
    store.setReadOnly(true)
  })

  await row.hover()
  await expect(hide).toBeDisabled()
  await page.keyboard.press('Meta+Shift+h')
  await expect(row).not.toHaveAttribute('data-hidden', 'true')
  canvas.assertNoErrors()
})
