import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'
import { expectDefined } from '#tests/helpers/assert'

const editor = useEditorSetupWithClear('/?test&no-rulers')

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
