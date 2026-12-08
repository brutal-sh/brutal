import { expect, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'

test('the document tab bar animates changes without moving its left edge', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/?test')
  await new CanvasHelper(page).waitForInit()

  const bar = page.locator('[data-slot="tab-bar"]')
  const add = bar.getByTestId('tabbar-new')
  const tabs = bar.getByTestId('tabbar-tab')
  const bounds = () =>
    bar.evaluate((element) => {
      const { x, width } = element.getBoundingClientRect()
      return { x, width }
    })
  const widthAnimation = () =>
    bar.evaluate((element) =>
      element
        .getAnimations()
        .some(
          (animation) =>
            animation.effect instanceof KeyframeEffect &&
            animation.effect.getKeyframes().some((frame) => 'width' in frame)
        )
    )

  const initialCount = await tabs.count()
  const initial = await bounds()
  await add.press('Enter')
  await expect(tabs).toHaveCount(initialCount + 1)
  await expect.poll(widthAnimation).toBe(true)
  await add.press('Enter')
  await expect(tabs).toHaveCount(initialCount + 2)
  await expect.poll(widthAnimation).toBe(false)
  const expanded = await bounds()
  expect(expanded.x).toBe(initial.x)
  expect(expanded.width).toBeGreaterThan(initial.width)

  await bar.getByTestId('tabbar-close').last().click()
  await expect(tabs).toHaveCount(initialCount + 1)
  await expect.poll(widthAnimation).toBe(true)
  await expect.poll(widthAnimation).toBe(false)
  expect((await bounds()).width).toBeLessThan(expanded.width)

  await add.press('Enter')
  await expect(tabs).toHaveCount(initialCount + 2)
  await expect.poll(widthAnimation).toBe(true)
  await page.setViewportSize({ width: 1100, height: 800 })
  await expect.poll(widthAnimation).toBe(false)
  expect((await bounds()).x).toBe(initial.x)
  await bar.getByTestId('tabbar-close').last().click()
  await expect(tabs).toHaveCount(initialCount + 1)
  await expect.poll(widthAnimation).toBe(false)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await add.press('Enter')
  await expect(tabs).toHaveCount(initialCount + 2)
  expect(await widthAnimation()).toBe(false)
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
  expect(errors).toEqual([])
})
