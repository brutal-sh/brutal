import { readFile } from 'node:fs/promises'

import { expect, test } from '@playwright/test'

import { CanvasHelper } from '#tests/helpers/canvas'
import { openAppMenu } from '#tests/helpers/menu'
import { editorSnapshot, seedPresentation } from '#tests/helpers/presentation/fixture'

for (const extension of ['brut', 'pen'] as const) {
  test(`slides retain their authored order in .${extension} and drive Present and PDF`, async ({
    page
  }, testInfo) => {
    await page.addInitScript(() => {
      window.showSaveFilePicker = undefined
      window.showOpenFilePicker = undefined
    })
    await page.goto('/?test')
    const canvas = new CanvasHelper(page)
    await canvas.waitForInit()
    await seedPresentation(page, 320)
    const stack = async () => (await editorSnapshot(page)).nodes.map((node) => node.name)
    const originalStack = await stack()

    const tab = page.getByRole('tab', { name: 'Slides', exact: true })
    await tab.click()
    const panel = page.getByRole('region', { name: 'Slides', exact: true })
    const opening = panel.getByRole('button', { name: 'Opening', exact: true })
    const closing = panel.getByRole('button', { name: 'Closing', exact: true })
    const thumbnailOrder = () =>
      panel
        .getByRole('button')
        .and(panel.locator('[aria-pressed]'))
        .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')))
    await expect.poll(thumbnailOrder).toEqual(['Opening', 'Closing'])

    await closing.dragTo(opening)
    await expect.poll(thumbnailOrder).toEqual(['Closing', 'Opening'])
    expect(await stack()).toEqual(originalStack)

    await canvas.undo()
    await expect.poll(thumbnailOrder).toEqual(['Opening', 'Closing'])
    await closing.press('Alt+ArrowUp')
    await expect.poll(thumbnailOrder).toEqual(['Closing', 'Opening'])
    await expect(closing).toBeFocused()
    await expect(panel.getByRole('status')).toContainText('Closing')
    expect(await stack()).toEqual(originalStack)

    page.once('dialog', (dialog) => dialog.accept(`ordered-slides.${extension}`))
    const pendingSave = page.waitForEvent('download')
    await (
      await openAppMenu(page, 'File')
    )
      .getByRole('menuitem', { name: /^Save(?:\s|$)/ })
      .first()
      .click()
    const saved = await pendingSave
    expect(saved.suggestedFilename()).toBe(`ordered-slides.${extension}`)
    const path = testInfo.outputPath(saved.suggestedFilename())
    await saved.saveAs(path)
    const bytes = await readFile(path)

    const chooser = page.waitForEvent('filechooser')
    await (await openAppMenu(page, 'File')).getByRole('menuitem', { name: /^Open…/ }).click()
    await (
      await chooser
    ).setFiles({
      name: `reopened-slides.${extension}`,
      mimeType: 'application/octet-stream',
      buffer: bytes
    })
    await expect(page.getByRole('tab', { name: /reopened-slides/ })).toBeVisible()
    await canvas.waitForInit()
    await tab.click()
    await expect.poll(thumbnailOrder).toEqual(['Closing', 'Opening'])
    expect(await stack()).toEqual(originalStack)
    await panel.screenshot({ path: testInfo.outputPath('reopened-slide-order.png') })

    await panel.getByRole('button', { name: 'Present', exact: true }).click()
    const presenter = page.getByRole('dialog', { name: 'Presentation', exact: true })
    await expect(presenter.getByRole('img', { name: 'Closing', exact: true })).toBeVisible()
    await presenter.getByRole('button', { name: 'Next slide', exact: true }).click()
    await expect(presenter.getByRole('img', { name: 'Opening', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')

    await panel.getByRole('button', { name: 'Export PDF', exact: true }).click()
    const pendingPDF = page.waitForEvent('download')
    await page.getByRole('menuitem', { name: 'Export all slides', exact: true }).click()
    const pdf = await pendingPDF
    const pdfPath = testInfo.outputPath('ordered-slides.pdf')
    await pdf.saveAs(pdfPath)
    const pdfBytes = (await readFile(pdfPath)).toString('latin1')
    const pageWidths = Array.from(
      pdfBytes.matchAll(/\/MediaBox \[0 0 ([\d.]+) [\d.]+\]/g),
      (match) => Math.round(Number(match[1]))
    )
    expect(pageWidths).toEqual([320, 640])
    canvas.assertNoErrors()
  })
}

test('opening a Pen deck exports its default slides in document order', async ({ page }) => {
  await page.addInitScript(() => {
    window.showSaveFilePicker = undefined
    window.showOpenFilePicker = undefined
  })
  await page.goto('/?test')
  const canvas = new CanvasHelper(page)
  await canvas.waitForInit()
  const frames = [
    { id: 'green', name: 'Three', x: 400, width: 80, fill: '#24a05a' },
    { id: 'red', name: 'Two', x: 0, width: 120, fill: '#c83037' },
    { id: 'blue', name: 'One', x: 200, width: 160, fill: '#0040ff' }
  ].map((frame) => ({ type: 'frame', y: 0, height: 120, layout: 'none', ...frame }))
  const chooser = page.waitForEvent('filechooser')
  await (await openAppMenu(page, 'File')).getByRole('menuitem', { name: /^Open…/ }).click()
  await (
    await chooser
  ).setFiles({
    name: 'slide-deck.pen',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(JSON.stringify({ version: '2.22', children: frames }))
  })
  await expect(page.getByRole('tab', { name: /slide-deck/ })).toBeVisible()
  await canvas.waitForInit()
  await page.getByRole('tab', { name: 'Slides', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Slides', exact: true })
  const slides = panel.getByRole('button').and(panel.locator('[aria-pressed]'))
  await expect(slides).toHaveCount(3)
  await expect(slides.nth(0)).toHaveAccessibleName('Three')
  await expect(slides.nth(1)).toHaveAccessibleName('Two')
  await expect(slides.nth(2)).toHaveAccessibleName('One')

  await panel.getByRole('button', { name: 'Export PDF', exact: true }).click()
  const pendingPDF = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'Export all slides', exact: true }).click()
  const pdf = await pendingPDF
  const bytes = (await readFile(await pdf.path())).toString('latin1')
  const widths = Array.from(bytes.matchAll(/\/MediaBox \[0 0 ([\d.]+) [\d.]+\]/g), (match) =>
    Math.round(Number(match[1]))
  )
  expect(widths).toEqual([80, 120, 160])
  canvas.assertNoErrors()
})
