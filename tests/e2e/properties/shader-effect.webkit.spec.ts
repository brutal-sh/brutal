import { readFile } from 'node:fs/promises'

import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'
import { readScenePixels } from '#tests/helpers/canvas/pixels'
import { shaderDriver } from '#tests/helpers/canvas/shader-driver'
import { mockOfficialCloudDiscovery } from '#tests/helpers/cloud/discovery'
import { openAppMenu } from '#tests/helpers/menu'
import { testPath } from '#tests/helpers/paths'
import { propertySection } from '#tests/helpers/properties'

const editor = useEditorSetupWithClear('/?test&no-rulers', mockOfficialCloudDiscovery)
const viewport = shaderDriver(() => editor.page)
const fragment = `
precision mediump float;
/** @resolution */
uniform vec2 size;
uniform sampler2D artwork;
/** @label Tone
 * @default 0
 * @range 0, 1
 */
uniform float tone;
void main() {
  float alpha = texture2D(artwork, gl_FragCoord.xy / size).a;
  gl_FragColor = vec4(mix(vec3(1.,0.,0.), vec3(0.,0.,1.), tone), alpha);
}
`

async function chooseShader(name: string, source: string) {
  const choosing = editor.page.waitForEvent('filechooser')
  await editor.page.getByRole('button', { name: 'Choose shader file', exact: true }).click()
  await (await choosing).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(source) })
}

test('add a shader effect, edit a uniform, and keep the last valid source after a rejected file', async () => {
  await viewport.resetViewport()
  await editor.canvas.drawRect(300, 300, 160, 100)
  const effects = propertySection(editor.page, 'Effects')
  await effects.getByRole('combobox', { name: 'Add effect', exact: true }).click()
  await editor.page.getByRole('option', { name: 'Shader', exact: true }).click()
  const popup = editor.page.locator('[data-effect-popup]')
  await expect(popup).toBeVisible()
  await chooseShader('effect.glsl', fragment)
  const tone = popup.getByRole('spinbutton', { name: 'Tone', exact: true })
  await expect(tone).toHaveAttribute('aria-valuenow', '0')
  const color = () => readScenePixels(editor.page, [{ x: 350, y: 350 }])
  await expect.poll(color).toEqual([[255, 0, 0, 255]])

  await tone.focus()
  await tone.fill('1')
  await tone.press('Enter')
  await expect(tone).toHaveAttribute('aria-valuenow', '1')
  await expect.poll(color).toEqual([[0, 0, 255, 255]])
  await chooseShader('invalid.glsl', 'void main(){ gl_FragColor = undefinedColor; }')
  await expect(popup.getByRole('alert')).toBeVisible()
  await expect.poll(color).toEqual([[0, 0, 255, 255]])
  await editor.page.screenshot({ path: test.info().outputPath('shader-effects.png') })
  await editor.page.keyboard.press('Escape')
  await effects.getByRole('button', { name: 'Shader', exact: true }).click()
  await expect(popup.getByRole('textbox', { name: 'Shader path or URL' })).toHaveValue(
    'effect.glsl'
  )
  await editor.page.keyboard.press('Escape')
  expect(await editor.canvas.screenshotCanvasRegion(560, 460)).toMatchSnapshot(
    'authored-shader-effect.png'
  )
  await editor.canvas.undo()
  await expect.poll(color).toEqual([[255, 0, 0, 255]])
  editor.canvas.assertNoErrors()
})

test('a shader effect queries the actual rasterized texture dimensions', async () => {
  await viewport.resetViewport()
  const page = editor.page
  const effects = propertySection(page, 'Effects')
  const popup = page.locator('[data-effect-popup]')
  const source = `
#version 100
uniform sampler2D artwork;
void main() {
  vec2 pixels = vec2(textureSize(artwork, 0));
  float alpha = texture2D(artwork, vec2(0.5)).a;
  gl_FragColor = vec4(pixels / 510., 0., alpha);
}
`
  for (const [x, width, height] of [
    [300, 160, 100],
    [520, 90, 60]
  ]) {
    await editor.canvas.drawRect(x, 300, width, height)
    await effects.getByRole('combobox', { name: 'Add effect', exact: true }).click()
    await page.getByRole('option', { name: 'Shader', exact: true }).click()
    await chooseShader('texture-size.glsl', source)
    await expect(popup.getByRole('alert')).toHaveCount(0)
    await expect
      .poll(() => readScenePixels(page, [{ x: x + 24, y: 324 }]))
      .toEqual([[width, height, 0, 255]])
    await page.keyboard.press('Escape')
  }
  expect(await editor.canvas.screenshotCanvasRegion(660, 440)).toMatchSnapshot(
    'shader-texture-dimensions.png'
  )
  editor.canvas.assertNoErrors()
})

test('a shader effect mirrors backdrop pixels and updates when a rear layer is hidden', async () => {
  const page = editor.page
  await page.evaluate(() => {
    window.showOpenFilePicker = undefined
    window.showSaveFilePicker = undefined
  })
  const choosingDocument = page.waitForEvent('filechooser')
  await page.keyboard.press('ControlOrMeta+o')
  await (await choosingDocument).setFiles(testPath('fixtures/shaders/backdrop-effect/document.pen'))
  await expect(page.getByRole('tab', { name: /^document/ })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  await page.getByRole('tab', { name: 'Layers', exact: true }).click()
  await page.getByText('Red shader target', { exact: true }).click()
  await viewport.resetViewport()

  const effects = propertySection(page, 'Effects')
  await effects.getByRole('combobox', { name: 'Add effect', exact: true }).click()
  await page.getByRole('option', { name: 'Shader', exact: true }).click()
  const popup = page.locator('[data-effect-popup]')
  await expect(popup).toBeVisible()
  const choosingShader = page.waitForEvent('filechooser')
  await popup.getByRole('button', { name: 'Choose shader file', exact: true }).click()
  await (await choosingShader).setFiles(testPath('fixtures/shaders/backdrop-effect/sample.glsl'))
  await expect(popup.getByRole('textbox', { name: 'Shader path or URL' })).toHaveValue(
    'sample.glsl'
  )
  await expect(
    popup
      .locator('[data-slot="shader-used-sources"]')
      .getByRole('button', { name: 'sample.glsl', exact: true })
  ).toBeVisible()
  await expect(popup.getByRole('alert')).toHaveCount(0)
  await page.keyboard.press('Escape')

  const offsets = [10, 34, 53, 75, 92, 102, 117]
  const pixels = () =>
    readScenePixels(
      page,
      offsets.map((x) => ({ x: 300 + x, y: 330 }))
    )
  const red = [255, 0, 0, 255]
  const blue = [0, 0, 255, 255]
  const yellow = [255, 255, 0, 255]
  const cyan = [0, 255, 255, 255]
  const magenta = [255, 0, 255, 255]
  // The last shader band samples the background at the actual magenta overlap.
  await expect.poll(pixels).toEqual([red, blue, yellow, yellow, blue, magenta, yellow])

  await page.getByText('Yellow backdrop band', { exact: true }).click()
  await propertySection(page, 'Appearance')
    .getByRole('button', { name: 'Toggle visibility' })
    .click()
  const exposedBase = [red, blue, cyan, cyan, blue, magenta, cyan]
  await expect.poll(pixels).toEqual(exposedBase)
  await editor.canvas.click(470, 380)
  expect(await editor.canvas.screenshotCanvasRegion(460, 390)).toMatchSnapshot(
    'shader-effect-backdrop.png'
  )

  await editor.canvas.selectAll()
  const exporting = page.waitForEvent('download')
  await page.keyboard.press('ControlOrMeta+Shift+e')
  const path = test.info().outputPath('shader-effect-backdrop.png')
  await (await exporting).saveAs(path)
  const png = await readFile(path)
  const exported = await page.evaluate(
    async ({ data, offsets }) => {
      const image = await createImageBitmap(new Blob([new Uint8Array(data)]))
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('PNG decode canvas unavailable')
      context.drawImage(image, 0, 0)
      image.close()
      return {
        size: [canvas.width, canvas.height],
        pixels: offsets.map((x) => Array.from(context.getImageData(x, 30, 1, 1).data))
      }
    },
    { data: [...png], offsets }
  )
  expect(exported).toEqual({ size: [127, 63], pixels: exposedBase })
  editor.canvas.assertNoErrors()
})

test('shader shape distance follows the alpha of the previous effect', async () => {
  const page = editor.page
  await page.evaluate(() => {
    window.showOpenFilePicker = undefined
    window.showSaveFilePicker = undefined
  })
  const choosing = page.waitForEvent('filechooser')
  await (await openAppMenu(page, 'File')).getByRole('menuitem', { name: /^Open…/ }).click()
  await (await choosing).setFiles(testPath('fixtures/shaders', 'shape-distance-effect.pen'))
  await expect(page.getByRole('tab', { name: /^shape-distance-effect/ })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  await page.getByRole('tab', { name: 'Layers', exact: true }).click()
  await page.getByText('Shape-distance QA', { exact: true }).click()
  await expect(
    propertySection(page, 'Effects').getByRole('button', { name: 'Remove effect' })
  ).toHaveCount(2)
  const file = await openAppMenu(page, 'File')
  await file.getByRole('menuitem', { name: 'Export selection…', exact: true }).hover()
  const exporting = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'PNG', exact: true }).click()
  const download = await exporting
  const path = test.info().outputPath('shader-effect-shape-distance.png')
  await download.saveAs(path)
  const png = await readFile(path)
  const pixels = await page.evaluate(
    async (data) => {
      const image = await createImageBitmap(new Blob([new Uint8Array(data)]))
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('PNG decode canvas unavailable')
      context.drawImage(image, 0, 0)
      image.close()
      return [
        [45, 60],
        [73, 60],
        [108, 60],
        [107, 12]
      ].map(([x, y]) => Array.from(context.getImageData(x, y, 1, 1).data))
    },
    [...png]
  )
  expect(pixels).toEqual([
    [255, 0, 255, 255],
    [0, 255, 255, 255],
    [0, 255, 0, 255],
    [255, 0, 0, 255]
  ])
  expect(png).toMatchSnapshot('shader-effect-shape-distance.png')
})

test('a shared shader previews and cancels at its position in each stack', async () => {
  await viewport.resetViewport()
  await editor.canvas.drawRect(300, 300, 135, 85)
  const page = editor.page
  const section = propertySection(page, 'Effects')
  const popup = page.locator('[data-effect-popup]')
  const add = section.getByRole('combobox', { name: 'Add effect', exact: true })
  await add.click()
  await page.getByRole('option', { name: 'Drop Shadow', exact: true }).click()
  await expect(popup).toBeVisible()
  await page.keyboard.press('Escape')
  await editor.canvas.drawRect(480, 300, 135, 85)
  await editor.canvas.selectAll()
  await add.click()
  await page.getByRole('option', { name: 'Shader', exact: true }).click()
  await expect(popup).toBeVisible()
  await chooseShader('effect.glsl', fragment)
  const colors = () =>
    readScenePixels(page, [
      { x: 350, y: 344 },
      { x: 530, y: 344 }
    ])
  await expect.poll(colors).toEqual([
    [255, 0, 0, 255],
    [255, 0, 0, 255]
  ])
  const tone = popup.getByRole('spinbutton', { name: 'Tone', exact: true })
  await tone.focus()
  await tone.fill('1')
  await expect.poll(colors).toEqual([
    [0, 0, 255, 255],
    [0, 0, 255, 255]
  ])
  await page.keyboard.press('Escape')
  await expect.poll(colors).toEqual([
    [255, 0, 0, 255],
    [255, 0, 0, 255]
  ])
  editor.canvas.assertNoErrors()
})

test('reorder a shader and blur by pointer and keyboard, then undo the order change', async () => {
  await viewport.resetViewport()
  await editor.canvas.drawRect(300, 300, 160, 100)
  const effects = propertySection(editor.page, 'Effects')
  const popup = editor.page.locator('[data-effect-popup]')
  for (const name of ['Layer Blur', 'Shader']) {
    await effects.getByRole('combobox', { name: 'Add effect', exact: true }).click()
    await editor.page.getByRole('option', { name, exact: true }).click()
    await expect(popup).toBeVisible()
    await editor.page.keyboard.press('Escape')
  }

  const shader = effects.getByRole('button', { name: 'Reorder Shader', exact: true })
  const blur = effects.getByRole('button', { name: 'Reorder Layer Blur', exact: true })
  const visibleOrder = effects.getByRole('button', { name: /^Reorder / })
  await expect(visibleOrder).toHaveCount(2)
  await expect(visibleOrder.first()).toHaveAccessibleName('Reorder Shader')
  await shader.dragTo(blur, { targetPosition: { x: 8, y: 15 } })
  await expect(visibleOrder.first()).toHaveAccessibleName('Reorder Layer Blur')

  await shader.press('ArrowUp')
  await expect(visibleOrder.first()).toHaveAccessibleName('Reorder Shader')
  await expect(shader).toBeFocused()
  await editor.canvas.undo()
  await expect(visibleOrder.first()).toHaveAccessibleName('Reorder Layer Blur')
})
