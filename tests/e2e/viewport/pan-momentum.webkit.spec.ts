import { expect, test, useIsolatedEditorSetupWithClear } from '#tests/e2e/fixtures'
import { expectDefined } from '#tests/helpers/assert'
import { addPages, currentPageName } from '#tests/helpers/pages'

const editor = useIsolatedEditorSetupWithClear('/?test&no-rulers')

test('a preceding wheel pan cannot cut short the next Hand drag momentum', async () => {
  const { page } = editor
  const surface = page.getByTestId('canvas-element')
  const bounds = expectDefined(await surface.boundingBox(), 'canvas bounds')
  const x = bounds.x + bounds.width / 2
  const y = bounds.y + bounds.height / 2
  const readPan = () =>
    page.evaluate(() => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor is unavailable')
      return { x: store.state.panX, phase: store.state.navigation.phase }
    })

  await page.keyboard.press('h')
  const start = new Date('2026-01-01T00:00:00Z')
  await page.clock.install({ time: start })
  await page.clock.pauseAt(new Date(start.getTime() + 500))

  await surface.dispatchEvent('wheel', { deltaY: 20, clientX: x, clientY: y, cancelable: true })
  await page.clock.runFor(32)
  expect((await readPan()).phase).toBe('settling')

  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.clock.runFor(16)
  await page.mouse.move(x + 30, y)
  await page.clock.runFor(16)
  await page.mouse.move(x + 70, y)
  await page.mouse.up()
  const released = await readPan()
  expect(released.phase).toBe('momentum')

  await page.clock.runFor(60)
  const beforeWheelDeadline = await readPan()
  expect(beforeWheelDeadline.x).toBeGreaterThan(released.x)
  expect(beforeWheelDeadline.phase).toBe('momentum')

  await page.clock.runFor(72)
  const afterWheelDeadline = await readPan()
  expect(afterWheelDeadline.x).toBeGreaterThan(beforeWheelDeadline.x)
  expect(afterWheelDeadline.phase).toBe('momentum')

  await page.clock.runFor(300)
  expect((await readPan()).phase).toBe('idle')
  editor.canvas.assertNoErrors()
})

test('switching pages while holding Hand keeps the destination camera', async () => {
  const { page } = editor
  await addPages(page, ['Destination'])
  const original = await currentPageName(page)
  const bounds = expectDefined(
    await page.getByTestId('canvas-element').boundingBox(),
    'canvas bounds'
  )
  const x = bounds.x + bounds.width / 2
  const y = bounds.y + bounds.height / 2
  const readCamera = () =>
    page.evaluate(() => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor is unavailable')
      return { x: store.state.panX, y: store.state.panY }
    })

  await page.keyboard.press('h')
  const start = new Date('2026-01-01T00:00:00Z')
  await page.clock.install({ time: start })
  await page.clock.pauseAt(new Date(start.getTime() + 500))

  await page.keyboard.press('PageDown')
  await expect.poll(() => currentPageName(page)).toBe('Destination')
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 80, y + 30)
  await page.clock.runFor(250)
  await page.mouse.up()
  const destination = await readCamera()

  await page.keyboard.press('PageUp')
  await expect.poll(() => currentPageName(page)).toBe(original)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 75, y)
  const originalAfterDrag = await readCamera()
  expect(originalAfterDrag).not.toEqual(destination)
  await page.keyboard.press('PageDown')
  await expect.poll(() => currentPageName(page)).toBe('Destination')
  expect(await readCamera()).toEqual(destination)

  await page.clock.runFor(16)
  await page.mouse.move(x + 110, y + 10)
  await page.mouse.up()
  await page.clock.runFor(350)
  expect(await readCamera()).toEqual(destination)

  await page.keyboard.press('PageUp')
  await expect.poll(() => currentPageName(page)).toBe(original)
  expect(await readCamera()).toEqual(originalAfterDrag)
  await page.keyboard.press('PageDown')
  await expect.poll(() => currentPageName(page)).toBe('Destination')

  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 40, y + 20)
  expect(await readCamera()).toEqual({ x: destination.x + 40, y: destination.y + 20 })
  await page.mouse.up()
  editor.canvas.assertNoErrors()
})
