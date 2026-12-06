import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'

const ctx = useEditorSetupWithClear()

test('an active text edit follows its renderer when switching document tabs', async () => {
  const { page, canvas } = ctx
  const originalTab = await page
    .getByTestId('tabbar-tab')
    .and(page.locator('[aria-selected="true"]'))
    .getAttribute('id')
  if (!originalTab) throw new Error('Original document tab missing')
  const id = await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Original editor missing')
    store.state.zoom = 1
    store.state.panX = 0
    store.state.panY = 0
    const id = store.createShape('TEXT', 120, 120, 200, 36)
    store.graph.updateNode(id, { text: 'Original' })
    store.startTextEditing(id)
    return id
  })
  const input = page.locator('textarea[data-canvas-text-input]')
  await expect(input).toBeFocused()
  await page.getByRole('button', { name: 'New design', exact: true }).click()
  await canvas.waitForInit()
  await page.locator(`[id="${originalTab}"]`).click()
  await canvas.waitForInit()

  await expect
    .poll(() => page.evaluate(() => !!window.openPencil?.getStore?.().textEditor?.getCaretRect()))
    .toBe(true)
  await page.evaluate(() => {
    document.addEventListener(
      'mousedown',
      (event) => {
        if (!(event.target instanceof HTMLCanvasElement)) return
        event.target.dataset.textFocusOnMouseDown = String(
          document.activeElement?.hasAttribute('data-canvas-text-input') ?? false
        )
      },
      { once: true }
    )
  })
  await canvas.click(130, 125)
  await expect(page.getByTestId('canvas-element')).toHaveAttribute(
    'data-text-focus-on-mouse-down',
    'true'
  )
  await expect(input).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' continued')
  await page.keyboard.press('Escape')
  await expect
    .poll(() => page.evaluate((id) => window.openPencil?.getStore?.().graph.getNode(id)?.text, id))
    .toBe('Original continued')
  canvas.assertNoErrors()
})
