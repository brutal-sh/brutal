import { expect, test } from '@playwright/test'

import { expectDefined } from '#tests/helpers/assert'
import { CanvasHelper } from '#tests/helpers/canvas'
import { mockOfficialCloudDiscovery } from '#tests/helpers/cloud/discovery'
import { getSelectedNode } from '#tests/helpers/store'

test('the design under the canvas center stays reachable when the window is tiled', async ({
  page
}) => {
  const wide = { width: 1440, height: 900 }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize(wide)
  await mockOfficialCloudDiscovery(page)
  await page.goto('/')
  const canvas = new CanvasHelper(page)
  await canvas.waitForInit()

  const desktop = expectDefined(await canvas.canvas.boundingBox(), 'desktop canvas')
  await canvas.drawRect(desktop.width / 2 - 64, desktop.height / 2 - 48, 128, 96)
  const rectangle = expectDefined(await getSelectedNode(page), 'drawn rectangle')
  await canvas.pressKey('Escape')

  for (const viewport of [{ width: 560, height: 400 }, wide]) {
    await page.setViewportSize(viewport)
    await canvas.waitForInit()
    const surface = canvas.canvas.getByTestId('canvas-element')
    await expect(surface).toBeVisible()
    await surface.click()
    await expect.poll(async () => (await getSelectedNode(page))?.id).toBe(rectangle.id)
    await canvas.pressKey('Escape')
  }
  canvas.assertNoErrors()
})
