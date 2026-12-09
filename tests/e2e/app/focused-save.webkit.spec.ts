import { readFile } from 'node:fs/promises'

import { expect, test, type Page } from '@playwright/test'

import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'

import { CanvasHelper } from '#tests/helpers/canvas'
import { mockOfficialCloudDiscovery } from '#tests/helpers/cloud/discovery'

async function saveAndReadLayer(page: Page, shortcut: string) {
  page.once('dialog', (dialog) => dialog.accept('focused.brut'))
  const download = page.waitForEvent('download')
  await page.keyboard.press(shortcut)
  const saved = await download
  const { graph } = await new IORegistry(BUILTIN_IO_FORMATS).readDocument({
    name: saved.suggestedFilename(),
    data: await readFile(await saved.path())
  })
  return graph.getChildren(graph.getPages()[0].id)[0]
}

test.beforeEach(async ({ page }) => {
  await mockOfficialCloudDiscovery(page)
  await page.addInitScript(() => {
    window.showSaveFilePicker = undefined
  })
  await page.goto('/?test&no-rulers')
})

test('Save includes an uncommitted inspector width', async ({ page }) => {
  const canvas = new CanvasHelper(page)
  await canvas.waitForInit()
  await canvas.drawRect(300, 240, 160, 80)
  const width = page
    .getByTestId('properties-panel')
    .getByRole('spinbutton', { name: 'Width', exact: true })
  await width.dblclick()
  await width.fill('237')
  await expect(width).toBeFocused()
  expect(await saveAndReadLayer(page, 'ControlOrMeta+KeyS')).toMatchObject({
    type: 'RECTANGLE',
    width: 237
  })
})

test('Save As keeps the canvas text input active and saves the current text', async ({ page }) => {
  const canvas = new CanvasHelper(page)
  await canvas.waitForInit()
  await canvas.selectTool('text')
  await canvas.click(300, 300)
  await page.keyboard.type('Live text')
  const input = page.locator('textarea[data-canvas-text-input]')
  await expect(input).toBeFocused()
  expect(await saveAndReadLayer(page, 'ControlOrMeta+Shift+KeyS')).toMatchObject({
    type: 'TEXT',
    text: 'Live text'
  })
  await expect(input).toBeFocused()
})
