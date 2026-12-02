import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'

const editor = useEditorSetupWithClear('/?test&no-rulers')

async function centerPoint() {
  const bounds = await editor.page.getByTestId('canvas-element').boundingBox()
  if (!bounds) throw new Error('Canvas is unavailable')
  expect(bounds.x).toBeGreaterThan(40)
  return editor.page.evaluate(
    ({ x, y }) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor is unavailable')
      return { zoom: store.state.zoom, point: store.screenToCanvas(x, y) }
    },
    { x: bounds.width / 2, y: bounds.height / 2 }
  )
}

for (const surface of ['floating controls', 'zoom menu'] as const) {
  test(`${surface} preserve the canvas center with an offset sidebar`, async () => {
    for (const action of ['Zoom out', 'Zoom in']) {
      const before = await centerPoint()
      if (surface === 'zoom menu') {
        await editor.page.getByTestId('zoom-dropdown-trigger').click()
        await editor.page.getByRole('menuitem', { name: new RegExp(`^${action}\\b`) }).click()
      } else {
        await editor.page.getByRole('button', { name: action, exact: true }).click()
      }
      const after = await centerPoint()
      if (action === 'Zoom out') expect(after.zoom).toBeLessThan(before.zoom)
      else expect(after.zoom).toBeGreaterThan(before.zoom)
      expect(after.point.x).toBeCloseTo(before.point.x, 5)
      expect(after.point.y).toBeCloseTo(before.point.y, 5)
    }
    editor.canvas.assertNoErrors()
  })
}

test('zoom steps return to a sub-percent fitted view of a large design', async () => {
  await editor.page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor is unavailable')
    const page = store.state.currentPageId
    store.graph.createNode('RECTANGLE', page, { x: 0, width: 600, height: 300 })
    store.graph.createNode('RECTANGLE', page, { x: 240_000, width: 600, height: 300 })
  })
  const trigger = editor.page.getByTestId('zoom-dropdown-trigger')
  await trigger.click()
  await editor.page.getByRole('menuitem', { name: /^Zoom to fit\b/ }).click()
  const fitted = await centerPoint()
  expect(fitted.zoom).toBeLessThan(0.01)
  const initialLabel = await trigger.innerText()

  await editor.page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  const zoomedIn = await centerPoint()
  expect(zoomedIn.zoom).toBeGreaterThan(fitted.zoom)
  await trigger.click()
  await editor.page.getByRole('menuitem', { name: /^Zoom out\b/ }).click()

  const returned = await centerPoint()
  expect(returned.zoom).toBeCloseTo(fitted.zoom, 10)
  expect(returned.point.x).toBeCloseTo(fitted.point.x, 5)
  expect(returned.point.y).toBeCloseTo(fitted.point.y, 5)
  expect(initialLabel).toMatch(/^0\.\d+%$/)
  await expect(trigger).toHaveText(initialLabel)

  await trigger.click()
  await editor.page.getByTestId('zoom-input-trigger').click()
  const input = editor.page.getByTestId('zoom-input')
  await input.fill('0.01%')
  await input.press('Enter')
  expect((await centerPoint()).zoom).toBeCloseTo(0.0001, 10)
  await expect(trigger).toHaveText('0.01%')
  await editor.page.keyboard.press('Escape')
  await editor.page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await expect(trigger).toHaveText('0.013%')
  editor.canvas.assertNoErrors()
})
