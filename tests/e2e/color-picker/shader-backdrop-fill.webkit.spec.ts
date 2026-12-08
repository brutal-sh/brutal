import { readFile } from 'node:fs/promises'

import { createCanvasKitRasterCodec, initCanvasKit } from '@open-pencil/core/io/formats/raster'

import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'
import { expectDefined } from '#tests/helpers/assert'
import { shaderDriver } from '#tests/helpers/canvas/shader-driver'
import { openAppMenu } from '#tests/helpers/menu'
import { testPath } from '#tests/helpers/paths'
import { propertyItems, propertySection } from '#tests/helpers/properties'

const editor = useEditorSetupWithClear('/?test&no-rulers')
const viewport = shaderDriver(() => editor.page)
const fixture = ['fixtures/shaders', 'backdrop-fill'] as const
const blue = [0, 0, 255, 255]
const yellow = [255, 255, 0, 255]
const cyan = [0, 255, 255, 255]
const magenta = [255, 0, 255, 255]
const offsets = [10, 59, 102, 117]

test('a shader fill repaints the settled canvas and exports the target over its original backdrop', async () => {
  const page = editor.page
  const codec = createCanvasKitRasterCodec(await initCanvasKit())
  await page.evaluate(() => {
    window.showOpenFilePicker = undefined
    window.showSaveFilePicker = undefined
  })
  const choosingDocument = page.waitForEvent('filechooser')
  await page.keyboard.press('ControlOrMeta+o')
  await (await choosingDocument).setFiles(testPath(...fixture, 'document.pen'))
  await expect(page.getByRole('tab', { name: /^document/ })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  await page.getByRole('tab', { name: 'Layers', exact: true }).click()
  await page.getByText('Backdrop fill target', { exact: true }).click()
  await viewport.resetViewport()

  await propertyItems(page, 'fills')
    .first()
    .getByRole('button', { name: 'Fill', exact: true })
    .click()
  await page.getByRole('button', { name: 'Shader', exact: true }).click()
  const choosingShader = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Choose shader file', exact: true }).click()
  await (await choosingShader).setFiles(testPath(...fixture, 'sample.glsl'))
  await expect(
    page
      .locator('[data-slot="shader-used-sources"]')
      .getByRole('button', { name: 'sample.glsl', exact: true })
  ).toBeVisible()
  await page.keyboard.press('Escape')

  const pixels = (png: Uint8Array, x: number, y: number) => {
    const image = expectDefined(codec.decode(png), 'decoded backdrop fill pixels')
    return offsets.map((offset) => {
      const index = (y * image.width + x + offset) * 4
      return Array.from(image.data.slice(index, index + 4))
    })
  }
  const canvas = async () => {
    await page.evaluate(() => window.openPencil?.test?.navigation?.waitForSettlement())
    const box = expectDefined(
      await page.getByTestId('scene-canvas-element').boundingBox(),
      'scene canvas bounds'
    )
    return page.screenshot({
      clip: { x: box.x + 300, y: box.y + 300, width: 127, height: 63 },
      scale: 'css'
    })
  }
  await editor.canvas.click(470, 380)
  await expect
    .poll(async () => pixels(await canvas(), 0, 30))
    .toEqual([yellow, blue, magenta, yellow])

  await page.getByText('Yellow backdrop band', { exact: true }).click()
  await propertySection(page, 'Appearance')
    .getByRole('button', { name: 'Toggle visibility' })
    .click()
  await editor.canvas.click(470, 380)
  await expect.poll(async () => pixels(await canvas(), 0, 30)).toEqual([cyan, blue, magenta, cyan])
  expect(await canvas()).toMatchSnapshot('shader-backdrop-fill.png')

  await page.getByText('Backdrop fill target', { exact: true }).click()
  const file = await openAppMenu(page, 'File')
  await file.getByRole('menuitem', { name: 'Export selection…', exact: true }).hover()
  const exporting = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'PNG', exact: true }).click()
  const path = test.info().outputPath('shader-backdrop-target.png')
  await (await exporting).saveAs(path)
  const png = await readFile(path)
  const image = expectDefined(codec.decode(png), 'exported target PNG')
  expect([image.width, image.height]).toEqual([127, 63])
  expect(pixels(png, 0, 30)).toEqual([cyan, blue, cyan, cyan])
  editor.canvas.assertNoErrors()
})
