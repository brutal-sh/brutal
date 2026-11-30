import { expect, test, useIsolatedEditorSetupWithClear } from '#tests/e2e/fixtures'
import { mockOfficialCloudDiscovery } from '#tests/helpers/cloud/discovery'
import { openAppMenu } from '#tests/helpers/menu'
import { propertyItems } from '#tests/helpers/properties'
import { getSelectedNode } from '#tests/helpers/store'

const editor = useIsolatedEditorSetupWithClear('/', async (page) => {
  await mockOfficialCloudDiscovery(page)
  await page.addInitScript(() => {
    window.showOpenFilePicker = undefined
    window.showSaveFilePicker = undefined
  })
})

test('apply a canvas crop, cancel a second edit and reopen the saved result', async ({
  page
}, info) => {
  await editor.canvas.drawRect(120, 140, 160, 120)
  const swatch = propertyItems(page, 'fills').first().getByTestId('fill-picker-swatch')
  await swatch.click()
  await page.getByTestId('fill-picker-tab-image').click()
  const image = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 240
    canvas.height = 120
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Missing PNG encoder')
    context.fillStyle = '#d74924'
    context.fillRect(0, 0, 120, 120)
    context.fillStyle = '#21855e'
    context.fillRect(120, 0, 120, 120)
    const png = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob)
        else reject(new Error('PNG encoding failed'))
      }, 'image/png')
    })
    return [...new Uint8Array(await png.arrayBuffer())]
  })
  const choosing = page.waitForEvent('filechooser')
  await page.getByTestId('fill-picker-choose-image').click()
  await (
    await choosing
  ).setFiles({
    name: 'crop-input.png',
    mimeType: 'image/png',
    buffer: Buffer.from(image)
  })
  await expect.poll(async () => (await getSelectedNode(page))?.fills[0]?.imageHash).toBeTruthy()
  const original = await getSelectedNode(page)
  if (!original) throw new Error('Missing selected image rectangle')
  const crop = page.getByRole('group', { name: 'Crop image' })
  const picker = page.locator('[data-picker-content]')
  await picker
    .getByRole('combobox')
    .filter({ hasText: /^Fill$/ })
    .click()
  await page.getByRole('option', { name: 'Crop', exact: true }).click()
  await expect(crop).toBeFocused()
  const first = await crop.getByRole('button', { name: 'Crop corner 1' }).boundingBox()
  const opposite = await crop.getByRole('button', { name: 'Crop corner 3' }).boundingBox()
  if (!first || !opposite) throw new Error('Missing crop handles')
  const x = (first.x + opposite.x + first.width) / 2
  const y = (first.y + opposite.y + first.height) / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 28, y, { steps: 4 })
  await page.mouse.up()
  await expect.poll(async () => (await getSelectedNode(page))?.x).toBeCloseTo(original.x + 28)
  await info.attach('interactive-crop', {
    body: await crop.screenshot({ animations: 'disabled' }),
    contentType: 'image/png'
  })
  await crop.getByRole('button', { name: 'Apply' }).click()
  await expect(crop).toHaveCount(0)
  await expect(swatch).toBeFocused()
  const applied = await getSelectedNode(page)
  if (!applied) throw new Error('Missing applied crop')
  expect(applied).toMatchObject({
    x: original.x + 28,
    y: original.y,
    width: 160,
    height: 120
  })
  expect(applied.fills[0].imageTransform?.m02).toBeCloseTo(17 / 60)
  expect(applied.fills[0].imageHash).toBe(original.fills[0].imageHash)

  await editor.canvas.undo()
  expect((await getSelectedNode(page))?.fills).toEqual(original.fills)
  await editor.canvas.redo()
  expect((await getSelectedNode(page))?.fills).toEqual(applied.fills)
  await swatch.click()
  await picker.getByRole('button', { name: 'Crop image', exact: true }).click()
  const corner = crop.getByRole('button', { name: 'Crop corner 3' })
  await corner.focus()
  await corner.press('Shift+ArrowLeft')
  expect((await getSelectedNode(page))?.width).toBe(150)
  await crop.getByRole('button', { name: 'Move image' }).click()
  await page.keyboard.press('ArrowLeft')
  expect((await getSelectedNode(page))?.fills[0].imageTransform?.m02).toBeCloseTo(23 / 80)
  await page.keyboard.press('Escape')
  await expect(crop).toHaveCount(0)
  expect((await getSelectedNode(page))?.width).toBe(160)
  expect((await getSelectedNode(page))?.fills).toEqual(applied.fills)

  await swatch.click()
  await picker.getByRole('button', { name: 'Crop image', exact: true }).click()
  await crop.getByRole('button', { name: 'Reset crop' }).click()
  expect(await getSelectedNode(page)).toMatchObject({ x: original.x - 40, width: 240 })
  await page.keyboard.press('Escape')
  expect((await getSelectedNode(page))?.fills).toEqual(applied.fills)

  page.once('dialog', (dialog) => dialog.accept('image-crop.pen'))
  const saving = page.waitForEvent('download')
  await (await openAppMenu(page, 'File')).getByRole('menuitem', { name: /^Save as…/ }).click()
  const path = info.outputPath('image-crop.pen')
  await (await saving).saveAs(path)
  const opening = page.waitForEvent('filechooser')
  await (await openAppMenu(page, 'File')).getByRole('menuitem', { name: /^Open…/ }).click()
  await (await opening).setFiles(path)
  await editor.canvas.waitForInit()
  await editor.canvas.selectAll()
  const reopened = await getSelectedNode(page)
  expect(reopened).toMatchObject({ x: applied.x, y: applied.y, width: 160, height: 120 })
  expect(reopened?.fills[0]).toMatchObject({ type: 'IMAGE', imageScaleMode: 'CROP' })
  expect(reopened?.fills[0].imageTransform?.m02).toBeCloseTo(17 / 60)
  editor.canvas.assertNoErrors()
})
