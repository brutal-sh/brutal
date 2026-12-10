import type { Page } from '@playwright/test'
import { fromUint8Array } from 'js-base64'

import { control, installPicker } from '#tests/helpers/browser/picker'

import { expect, test } from '../fixtures'

test.beforeEach(installPicker)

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

async function addGutterFixture(page: Page) {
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
}

test('marks configured flex and grid gutters at their laid-out positions', async ({ page }) => {
  await addGutterFixture(page)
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
