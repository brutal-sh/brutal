import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'
import { gradientDriver } from '#tests/helpers/canvas/gradient/driver'

// Figma desktop 126: a linear gradient shows its line, end dots, and stop squares; radial and
// diamond add a centre and a second radius dot; angular draws its ellipse with squares outside it.

const editor = useEditorSetupWithClear('/?test&no-chrome&no-rulers')

const gradient = gradientDriver(() => editor.page)

for (const type of [
  'GRADIENT_LINEAR',
  'GRADIENT_RADIAL',
  'GRADIENT_ANGULAR',
  'GRADIENT_DIAMOND'
] as const) {
  test(`${type.toLowerCase()} gradient handles`, async () => {
    const nodeId = await gradient.show(type)
    await gradient.edit(nodeId)
    await editor.canvas.waitForRender()
    expect(await editor.canvas.screenshotCanvasRegion(600, 480)).toMatchSnapshot(
      `${type.toLowerCase()}.png`
    )
    editor.canvas.assertNoErrors()
  })
}

test('an angular radius drag rotates the rectangular gradient and its handles', async () => {
  const nodeId = await gradient.show('GRADIENT_ANGULAR')
  await gradient.edit(nodeId)
  await editor.canvas.waitForRender()

  const before = await gradient.fill(nodeId)
  const radius = gradient.point(200, 70)
  const target = gradient.point(155, 25)
  await editor.canvas.drag(radius.x, radius.y, target.x, target.y)
  await editor.canvas.waitForRender()

  expect((await gradient.fill(nodeId))?.transform).not.toEqual(before?.transform)
  expect(await editor.canvas.screenshotCanvasRegion(600, 480)).toMatchSnapshot(
    'gradient-angular-rotated.png'
  )
  editor.canvas.assertNoErrors()
})
