import { expect, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'
import { shaderDriver } from '#tests/helpers/canvas/shader-driver'
import { openAppMenu } from '#tests/helpers/menu'

test('opens Pen blurs and shadows with their expected canvas falloff', async ({ page }) => {
  await page.goto('/?test&no-rulers')
  const canvas = new CanvasHelper(page)
  await canvas.waitForInit()
  const chooser = page.waitForEvent('filechooser')
  await (await openAppMenu(page, 'File')).getByRole('menuitem', { name: /^Open…/ }).click()
  await (
    await chooser
  ).setFiles({
    name: 'Pen Blur QA.pen',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        version: '2.25',
        children: [
          ...(['outer', 'inner'] as const).map((shadowType, index) => ({
            type: 'rectangle',
            id: `shadow-${shadowType}`,
            x: 116,
            y: 95 + 130 * index,
            width: 116,
            height: 70,
            fill: '#c4defc',
            effect: {
              type: 'shadow',
              shadowType,
              blur: 16,
              offset: { x: 12, y: 14 },
              color: '#1a254ab0'
            }
          })),
          {
            type: 'group',
            id: 'blur',
            x: 365,
            y: 230,
            effect: { type: 'blur', radius: 12 },
            children: [
              { type: 'rectangle', id: 'blue', width: 60, height: 64, fill: '#2563EB' },
              { type: 'rectangle', id: 'red', x: 72, width: 60, height: 64, fill: '#DC2626' }
            ]
          },
          {
            type: 'frame',
            id: 'backdrop',
            layout: 'none',
            x: 300,
            y: 70,
            width: 196,
            height: 120,
            children: [
              ...Array.from({ length: 12 }, (_, index) => ({
                type: 'rectangle',
                id: `stripe-${index}`,
                x: 16 * index,
                width: 16,
                height: 120,
                fill: index % 2 ? '#d7dfed' : '#26304a'
              })),
              {
                type: 'rectangle',
                id: 'glass',
                x: 42,
                y: 33,
                width: 118,
                height: 66,
                fill: '#ffffff2e',
                effect: { type: 'background_blur', radius: 12 }
              }
            ]
          }
        ]
      })
    )
  })
  await expect(page.getByRole('tab', { name: /Pen Blur QA/ })).toBeVisible()
  await canvas.waitForInit()
  await shaderDriver(() => page).resetViewport()

  expect(await canvas.screenshotCanvasRegion(560, 370)).toMatchSnapshot('pen-layer-blur.png')
  canvas.assertNoErrors()
})
