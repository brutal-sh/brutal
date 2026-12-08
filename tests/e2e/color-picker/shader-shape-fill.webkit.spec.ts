import { readFile } from 'node:fs/promises'

import { createCanvasKitRasterCodec, initCanvasKit } from '@open-pencil/core/io/formats/raster'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'
import { expectDefined } from '#tests/helpers/assert'
import { readScenePixels } from '#tests/helpers/canvas/pixels'
import { vectorEditDriver } from '#tests/helpers/canvas/vector-edit/driver'
import { openAppMenu } from '#tests/helpers/menu'
import { testPath } from '#tests/helpers/paths'
import { getSelectedNode } from '#tests/helpers/store'

const editor = useEditorSetupWithClear('/?test&no-rulers')
const vector = vectorEditDriver(() => editor.page)
const frameName = 'Distance samples'
const circleCenter = { x: 60, y: 60 }
const pathCenter = { x: 206, y: 60 }
const notch = { x: 226, y: 60 }
const sibling = { x: 280, y: 8 }
const green = [0, 255, 0, 255]
const blue = [0, 0, 255, 255]
const transparent = [0, 0, 0, 0]
const orange = [244, 125, 32, 255]

function canvasPoints(points: readonly Vector[]) {
  return editor.page.evaluate(
    ({ frameName, points }) => {
      const store = window.openPencil?.getStore?.()
      const frame = store?.graph
        .getChildren(store.state.currentPageId)
        .find((layer) => layer.name === frameName)
      if (!store || !frame) throw new Error('Opened shape fixture frame unavailable')
      const { zoom, panX, panY } = store.state
      return points.map((point) => ({
        x: (frame.x + point.x) * zoom + panX,
        y: (frame.y + point.y) * zoom + panY
      }))
    },
    { frameName, points }
  )
}

async function exportSamples(filename: string) {
  const page = editor.page
  await page.getByText(frameName, { exact: true }).click()
  const file = await openAppMenu(page, 'File')
  await file.getByRole('menuitem', { name: 'Export selection…', exact: true }).hover()
  const exporting = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'PNG', exact: true }).click()
  const path = test.info().outputPath(filename)
  await (await exporting).saveAs(path)
  const png = await readFile(path)
  const codec = createCanvasKitRasterCodec(await initCanvasKit())
  const image = expectDefined(codec.decode(png), 'exported shape fill PNG')
  expect({ width: image.width, height: image.height }).toEqual({ width: 288, height: 120 })
  const pixels = [circleCenter, pathCenter, notch, sibling].map((point) => {
    const offset = (point.y * image.width + point.x) * 4
    return Array.from(image.data.slice(offset, offset + 4))
  })
  return { png, pixels }
}

test('shape-aware fills keep layer contours distinct after a same-size vertex edit and PNG export', async () => {
  test.setTimeout(60_000)
  const page = editor.page
  await page.evaluate(() => {
    window.showOpenFilePicker = undefined
    window.showSaveFilePicker = undefined
  })
  const choosing = page.waitForEvent('filechooser')
  await (await openAppMenu(page, 'File')).getByRole('menuitem', { name: /^Open…/ }).click()
  await (await choosing).setFiles(testPath('fixtures/shaders', 'shape-distance-fill.pen'))
  await expect(page.getByRole('tab', { name: /^shape-distance-fill/ })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  await page.getByRole('tab', { name: 'Layers', exact: true }).click()

  const sceneSamples = async () =>
    readScenePixels(page, await canvasPoints([circleCenter, pathCenter, sibling]))
  await expect.poll(sceneSamples).toEqual([green, blue, orange])
  const before = await exportSamples('shape-fill-before.png')
  expect(before.pixels).toEqual([green, blue, transparent, orange])

  const disclosure = page.getByRole('button', { name: frameName, exact: true })
  if ((await disclosure.getAttribute('aria-expanded')) === 'false') await disclosure.click()
  await page.getByText('Notched path', { exact: true }).click()
  const original = expectDefined(await getSelectedNode(page), 'selected notched path')
  expect(original).toMatchObject({ width: 120, height: 120 })

  await page.getByTestId('canvas-element').focus()
  await page.keyboard.press('Enter')
  await expect.poll(vector.editedNode).toBe(original.id)

  // Move one inner vertex of the notch. The four exterior corners keep the same layer bounds.
  const [from, to] = await canvasPoints([
    { x: 212, y: 45 },
    { x: 256, y: 45 }
  ])
  await editor.canvas.dragBetween(from, to)
  await page.keyboard.press('Escape')
  await expect.poll(vector.editedNode).toBeNull()
  expect(await getSelectedNode(page)).toMatchObject({ id: original.id, width: 120, height: 120 })

  await expect.poll(sceneSamples).toEqual([green, green, orange])
  const after = await exportSamples('shape-fill-after.png')
  expect(after.pixels).toEqual([green, green, blue, orange])
  expect(after.png).toMatchSnapshot('shape-fill-after.png')
  editor.canvas.assertNoErrors()
})
