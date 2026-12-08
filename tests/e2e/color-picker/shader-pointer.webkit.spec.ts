import { readFile } from 'node:fs/promises'

import { createCanvasKitRasterCodec, initCanvasKit } from '@open-pencil/core/io/formats/raster'

import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'
import { expectDefined } from '#tests/helpers/assert'
import { readScenePixels } from '#tests/helpers/canvas/pixels'
import { shaderDriver } from '#tests/helpers/canvas/shader-driver'
import { propertySection } from '#tests/helpers/properties'
import { getSelectedNode } from '#tests/helpers/store'

const editor = useEditorSetupWithClear('/?test&no-rulers')
const shader = shaderDriver(() => editor.page)

test('a pointer-driven shader follows each transformed copy while its exported still uses the center', async () => {
  await shader.openPicker(editor.canvas)
  await shader.chooseSource('pointer.glsl')
  await expect(editor.page.getByRole('textbox', { name: 'Shader path or URL' })).toHaveValue(
    'pointer.glsl'
  )
  await shader.settle()
  await expect
    .poll(async () => (await shader.read())?.pixels?.[0], { timeout: 15000 })
    .toEqual([160, 120, 128, 255])
  const original = expectDefined(await getSelectedNode(editor.page), 'pointer shader layer')
  await editor.page.keyboard.press('Escape')
  await shader.resize(original.id, 100, 80)
  await shader.settle()
  await editor.page.keyboard.press('ControlOrMeta+d')
  const copy = expectDefined(await getSelectedNode(editor.page), 'duplicated shader')
  const shared = await editor.page.evaluate(
    ({ first, second }) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      store.graph.updateNode(first, { x: 260, y: 270 })
      store.graph.updateNode(second, { x: 420, y: 270, rotation: 90 })
      store.setZoomAroundPoint(1.2, 0, 0)
      store.pan(30, -10)
      store.requestRender()
      return (
        store.graph.getNode(first)?.fills[0].imageHash ===
        store.graph.getNode(second)?.fills[0].imageHash
      )
    },
    { first: original.id, second: copy.id }
  )
  expect(shared).toBe(true)
  const rect = expectDefined(
    await editor.page.getByTestId('scene-canvas-element').boundingBox(),
    'canvas bounds'
  )
  const centers = [
    { x: 402, y: 362 },
    { x: 594, y: 362 }
  ]
  for (const [screenX, screenY, first, second] of [
    [618, 338, [230, 60], [30, 60]],
    [606, 374, [220, 30], [60, 50]]
  ] as const) {
    await editor.page.mouse.move(rect.x + screenX, rect.y + screenY)
    await expect
      .poll(async () => {
        const pixels = await readScenePixels(editor.page, centers)
        return [first, second].every((expected, i) =>
          expected.every((value, channel) => Math.abs(value - pixels[i][channel]) <= 2)
        )
      })
      .toBe(true)
  }
  await expect.poll(async () => (await shader.read())?.pixels?.[0]).toEqual([50, 40, 128, 255])
  await editor.page.evaluate(() => {
    window.showSaveFilePicker = undefined
  })
  const panel = propertySection(editor.page, 'Export')
  await panel.getByRole('combobox', { name: 'Export scale' }).click()
  await editor.page.getByRole('option', { name: '1x', exact: true }).click()
  const downloading = editor.page.waitForEvent('download')
  await panel.getByRole('button', { name: 'Export layer', exact: true }).click()
  const path = test.info().outputPath('pointer-center.png')
  await (await downloading).saveAs(path)
  const exported = await readFile(path)
  expect(exported).toMatchSnapshot('pointer-center.png', { maxDiffPixelRatio: 0, threshold: 0 })
  const image = expectDefined(
    createCanvasKitRasterCodec(await initCanvasKit()).decode(exported),
    'exported pointer PNG'
  )
  const center = (Math.floor(image.height / 2) * image.width + Math.floor(image.width / 2)) * 4
  expect(Array.from(image.data.slice(center, center + 4))).toEqual([50, 40, 128, 255])
  editor.canvas.assertNoErrors()
})
