import { createCanvasKitRasterCodec, initCanvasKit } from '@open-pencil/core/io/formats/raster'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'
import { expectDefined } from '#tests/helpers/assert'
import { vectorEditDriver } from '#tests/helpers/canvas/vector-edit/driver'
import { openAppMenu } from '#tests/helpers/menu'
import { testPath } from '#tests/helpers/paths'
import { getSelectedNode } from '#tests/helpers/store'

const frameName = 'Distance samples'
const pathName = 'Notched path'
const pathCenter = { x: 206, y: 60 }

for (const renderer of ['retained', 'tiled']) {
  test.describe(renderer, () => {
    const editor = useEditorSetupWithClear(`/?test&no-rulers&renderer=${renderer}`)
    const vector = vectorEditDriver(() => editor.page)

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

    test('a nested shape shader animates while idle before and after a same-size vertex edit', async () => {
      const { page, canvas } = editor
      await page.evaluate(() => {
        window.showOpenFilePicker = undefined
      })
      const choosing = page.waitForEvent('filechooser')
      await (await openAppMenu(page, 'File')).getByRole('menuitem', { name: /^Open…/ }).click()
      await (await choosing).setFiles(testPath('fixtures/shaders', 'shape-distance-clock.pen'))
      await expect(page.getByRole('tab', { name: /^shape-distance-clock/ })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await page.getByRole('tab', { name: 'Layers', exact: true }).click()
      const disclosure = page.getByRole('button', { name: frameName, exact: true })
      if ((await disclosure.getAttribute('aria-expanded')) === 'false') await disclosure.click()
      await page.getByText(pathName, { exact: true }).click()
      const original = expectDefined(await getSelectedNode(page), 'selected notched path')

      await expect(
        page.evaluate(
          () =>
            window.openPencil
              ?.getStore?.()
              .canvasRenderers.find((candidate) => candidate.tracksSceneSettlement)
              ?.tiledSceneEnabled
        )
      ).resolves.toBe(renderer === 'tiled')

      const codec = createCanvasKitRasterCodec(await initCanvasKit())
      async function sampleDisplayedContour() {
        const [point] = await canvasPoints([pathCenter])
        const bounds = expectDefined(
          await page.getByTestId('scene-canvas-element').boundingBox(),
          'scene canvas bounds'
        )
        // Reading the scene renderer directly can redraw it and hide a stale presentation cache.
        const png = await page.screenshot({
          clip: {
            x: Math.floor(point.x + bounds.x),
            y: Math.floor(point.y + bounds.y),
            width: 1,
            height: 1
          },
          scale: 'css'
        })
        return [...expectDefined(codec.decode(png), 'displayed shader pixel').data]
      }

      // Red encodes time. Green and blue distinguish the contour before and after the edit.
      await expect
        .poll(async () => (await sampleDisplayedContour()).slice(1))
        .toEqual([0, 255, 255])
      const [initialClock] = await sampleDisplayedContour()
      await expect
        .poll(async () => (await sampleDisplayedContour())[0], {
          message: 'visible clock advances while the canvas is idle'
        })
        .toBeGreaterThan(initialClock)
      const [clockBeforeEdit] = await sampleDisplayedContour()

      await page.getByTestId('canvas-element').focus()
      await page.keyboard.press('Enter')
      await expect.poll(vector.editedNode).toBe(original.id)
      const [from, to] = await canvasPoints([
        { x: 212, y: 45 },
        { x: 256, y: 45 }
      ])
      await canvas.dragBetween(from, to)
      await page.keyboard.press('Escape')
      await expect.poll(vector.editedNode).toBeNull()
      expect(await getSelectedNode(page)).toMatchObject({
        id: original.id,
        width: original.width,
        height: original.height
      })

      await expect
        .poll(async () => (await sampleDisplayedContour()).slice(1))
        .toEqual([255, 0, 255])
      const [firstEditedClock] = await sampleDisplayedContour()
      expect(firstEditedClock).toBeGreaterThanOrEqual(clockBeforeEdit)
      await expect
        .poll(async () => (await sampleDisplayedContour())[0], {
          message: 'visible clock keeps advancing after the contour changes'
        })
        .toBeGreaterThan(firstEditedClock)
      canvas.assertNoErrors()
    })
  })
}
