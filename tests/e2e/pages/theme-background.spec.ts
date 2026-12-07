import { expect, test, type Page } from '@playwright/test'
import { fromUint8Array } from 'js-base64'

// The independent editor uses Pen's observed dark canvas default, #18181B.
// These specs open the app without CanvasHelper, whose init keeps other specs on the light page.

const DARK = 0x18 / 255
const LIGHT = 0.96

async function openFresh(page: Page) {
  await page.goto('/')
  await page.getByTestId('canvas-element').and(page.locator('[data-ready="1"]')).waitFor()
  await page.locator('#loader').waitFor({ state: 'detached' })
}

function currentPageColor(page: Page) {
  return page.evaluate(() => window.openPencil?.getStore?.()?.state.pageColor.r)
}

test('a new document and its new pages take the dark page in the dark theme', async ({ page }) => {
  await openFresh(page)
  expect(await currentPageColor(page)).toBeCloseTo(DARK, 3)
  const pageId = await page.evaluate(() => window.openPencil?.getStore?.()?.addPage())
  await expect
    .poll(() => page.evaluate(() => window.openPencil?.getStore?.()?.state.currentPageId))
    .toBe(pageId)
  expect(await currentPageColor(page)).toBeCloseTo(DARK, 3)
})

test('the light theme starts documents on the light page', async ({ page }) => {
  await openFresh(page)
  await page.getByRole('button', { name: 'Main menu', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Toggle Light/Dark mode', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  // The theme setting persists, so the reloaded app starts a new document in it.
  await page.reload()
  await page.getByTestId('canvas-element').and(page.locator('[data-ready="1"]')).waitFor()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  expect(await currentPageColor(page)).toBeCloseTo(LIGHT, 3)
})

test('the authored page color reaches the workspace edges when chrome differs', async ({
  page
}) => {
  await page.setViewportSize({ width: 1000, height: 680 })
  await openFresh(page)
  await page.getByRole('button', { name: 'Main menu', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Toggle Light/Dark mode', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.evaluate(() => {
    const editor = window.openPencil?.getStore?.()
    if (!editor) throw new Error('Editor unavailable')
    editor.setPageColor({ r: 28 / 255, g: 36 / 255, b: 53 / 255, a: 1 })
  })

  const workspace = page.getByTestId('editor-canvas-surface')
  const sample = async () => {
    const bounds = await workspace.boundingBox()
    if (!bounds) throw new Error('Editor workspace unavailable')
    const x = Math.floor(bounds.x + bounds.width / 2)
    const yy = [
      Math.floor(bounds.y - 6),
      Math.floor(bounds.y + 100),
      Math.floor(bounds.y + bounds.height + 5)
    ]
    return page.evaluate(
      async ({ file, x, yy }) => {
        const image = new Image()
        image.src = `data:image/png;base64,${file}`
        await image.decode()
        const copy = document.createElement('canvas')
        copy.width = image.width
        copy.height = image.height
        const context = copy.getContext('2d')
        if (!context) throw new Error('2D context unavailable')
        context.drawImage(image, 0, 0)
        return yy.map((y) => Array.from(context.getImageData(x, y, 1, 1).data))
      },
      { file: fromUint8Array(await page.screenshot({ scale: 'css' })), x, yy }
    )
  }
  const expected = [28, 36, 53, 255]
  await expect.poll(sample).toEqual([expected, expected, expected])

  await page.getByRole('button', { name: 'Toggle sidebar', exact: true }).click()
  await page.setViewportSize({ width: 860, height: 620 })
  await expect.poll(sample).toEqual([expected, expected, expected])

  const bounds = await workspace.boundingBox()
  if (!bounds) throw new Error('Editor workspace unavailable')
  const x = Math.floor(bounds.x + bounds.width / 2)
  const bottom = Math.floor(bounds.y + bounds.height + 5)
  await page.keyboard.press('r')
  await page.mouse.move(x, bottom)
  await page.mouse.down()
  await page.mouse.move(x + 24, bottom - 16, { steps: 4 })
  await page.mouse.up()
  const drawn = await page.evaluate(() => {
    const editor = window.openPencil?.getStore?.()
    if (!editor) throw new Error('Editor unavailable')
    return editor.graph.getChildren(editor.state.currentPageId).map(({ type, width, height }) => ({
      type,
      width,
      height
    }))
  })
  expect(drawn).toEqual([{ type: 'RECTANGLE', width: 24, height: 16 }])
})
