import { readFile } from 'node:fs/promises'

import { createCanvasKitRasterCodec, initCanvasKit } from '@open-pencil/core/io/formats/raster'

import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'
import { expectDefined } from '#tests/helpers/assert'
import { shaderDriver } from '#tests/helpers/canvas/shader-driver'
import { openAppMenu } from '#tests/helpers/menu'
import { testPath } from '#tests/helpers/paths'
import { propertyItems } from '#tests/helpers/properties'

const editor = useEditorSetupWithClear('/?test&no-rulers')
const shader = shaderDriver(() => editor.page)
const blue = [0, 0, 255, 255]
const yellow = [255, 255, 0, 255]

test('a live backdrop fill responds to elapsed time and the layer-local pointer', async () => {
  const { page, canvas } = editor
  const codec = createCanvasKitRasterCodec(await initCanvasKit())
  await page.evaluate(() => {
    window.showOpenFilePicker = undefined
    window.showSaveFilePicker = undefined
  })
  const opening = page.waitForEvent('filechooser')
  await page.keyboard.press('ControlOrMeta+o')
  await (await opening).setFiles(testPath('fixtures/shaders/backdrop-fill', 'document.pen'))
  await expect(page.getByRole('tab', { name: /^document/ })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  await page.getByRole('tab', { name: 'Layers', exact: true }).click()
  const target = page.getByText('Backdrop fill target', { exact: true })
  await target.click()
  await shader.resetViewport()

  await propertyItems(page, 'fills')
    .first()
    .getByRole('button', { name: 'Fill', exact: true })
    .click()
  await page.getByRole('button', { name: 'Shader', exact: true }).click()
  await shader.chooseSource('backdrop-motion.glsl')
  await expect(
    page.locator('[data-slot="shader-used-sources"]').getByRole('button', {
      name: 'backdrop-motion.glsl',
      exact: true
    })
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await canvas.click(470, 380)

  const bounds = expectDefined(
    await page.getByTestId('scene-canvas-element').boundingBox(),
    'canvas bounds'
  )
  const sceneX = bounds.x + 300
  const sceneY = bounds.y + 330
  const samples = (png: Uint8Array, y: number) => {
    const image = expectDefined(codec.decode(png), 'decoded shader pixels')
    return [20, 60, 90].map((x) => {
      const offset = (y * image.width + x) * 4
      return Array.from(image.data.slice(offset, offset + 4))
    })
  }
  const visible = async () =>
    samples(
      await page.screenshot({
        clip: { x: sceneX, y: sceneY, width: 127, height: 1 },
        scale: 'css'
      }),
      0
    )
  const intervals = [60, 90, 130, 170]
  const timedBands = async () => (await visible()).slice(0, 2)
  const pointerBand = async () => (await visible())[2]

  await expect.poll(timedBands, { intervals }).toEqual([blue, yellow])
  await expect.poll(timedBands, { intervals }).toEqual([blue, blue])
  await page.mouse.move(sceneX + 20, sceneY)
  await expect.poll(pointerBand, { intervals }).toEqual(blue)
  await page.mouse.move(sceneX + 90, sceneY)
  await expect.poll(pointerBand, { intervals }).toEqual(yellow)

  await target.click()
  const file = await openAppMenu(page, 'File')
  await file.getByRole('menuitem', { name: 'Export selection…', exact: true }).hover()
  const exporting = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'PNG', exact: true }).click()
  const path = test.info().outputPath('shader-backdrop-motion.png')
  await (await exporting).saveAs(path)
  const png = await readFile(path)
  expect(samples(png, 30)).toEqual([blue, yellow, yellow])
  expect(png).toMatchSnapshot('shader-backdrop-motion.png')
  canvas.assertNoErrors()
})
