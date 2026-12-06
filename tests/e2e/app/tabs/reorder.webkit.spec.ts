import { expect, test } from '#tests/e2e/fixtures'
import { expectDefined } from '#tests/helpers/assert'
import { CanvasHelper } from '#tests/helpers/canvas'
import { mockOfficialCloudDiscovery } from '#tests/helpers/cloud/discovery'

test('drags document tabs around their siblings without moving Home', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockOfficialCloudDiscovery(page)
  await page.goto('/')
  const newTab = page.getByTestId('tabbar-new')
  await new CanvasHelper(page).waitForInit()
  await newTab.click()
  await newTab.click()
  const tabs = page.getByTestId('tabbar-tab')
  await expect(tabs).toHaveCount(4)
  const order = () => tabs.evaluateAll((elements) => elements.map((tab) => tab.id))
  const [home, first, middle, last] = await order()
  const byId = (id: string) => tabs.and(page.locator(`[id="${id}"]`))
  const source = byId(middle)
  await source.click()

  const drag = async (targetId: string, side: 'before' | 'after') => {
    const from = expectDefined(await source.boundingBox(), 'source tab')
    const target = expectDefined(await byId(targetId).boundingBox(), 'target tab')
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(
      target.x + target.width * (side === 'before' ? 0.2 : 0.8),
      from.y + from.height / 2,
      { steps: 10 }
    )
    await page.mouse.up()
  }

  await drag(first, 'before')
  await expect.poll(order).toEqual([home, middle, first, last])
  await expect(source).toHaveAttribute('aria-selected', 'true')
  await drag(last, 'after')
  await expect.poll(order).toEqual([home, first, last, middle])
  await expect(source).toHaveAttribute('aria-selected', 'true')

  await byId(last).click()
  await expect(byId(last)).toHaveAttribute('aria-selected', 'true')
  await source.locator('..').getByTestId('tabbar-close').click()
  await expect.poll(order).toEqual([home, first, last])

  await page.setViewportSize({ width: 800, height: 720 })
  for (let count = 0; count < 6; count++) await newTab.click()
  const overflowingOrder = await order()
  const moved = expectDefined(overflowingOrder.at(-1), 'last tab')
  const row = page.locator('[data-slot="document-tab-scroller"]')
  const scrollLeft = () => row.evaluate((element) => Math.round(element.scrollLeft))
  await expect.poll(scrollLeft).toBeGreaterThan(0)
  const start = expectDefined(await byId(home).boundingBox(), 'Home tab bounds')
  const viewport = expectDefined(await row.boundingBox(), 'tab viewport')
  expect(start.x + start.width).toBeLessThanOrEqual(viewport.x)
  const from = expectDefined(await byId(moved).boundingBox(), 'last tab bounds')
  const y = from.y + from.height / 2
  await page.mouse.move(from.x + from.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(viewport.x + 5, y, { steps: 10 })
  await expect(byId(moved).locator('..')).toHaveAttribute('data-tab-dragging', 'true')
  await expect.poll(scrollLeft).toBe(0)
  const drop = expectDefined(await byId(first).boundingBox(), 'first tab bounds')
  await page.mouse.move(drop.x + drop.width * 0.2, y)
  const dropRow = byId(first).locator('..')
  await expect(dropRow).toHaveAttribute('data-tab-drop', 'before')
  expect(await dropRow.evaluate((element) => getComputedStyle(element, '::before').width)).toBe(
    '2px'
  )
  await page.mouse.up()
  await expect.poll(order).toEqual([home, moved, ...overflowingOrder.slice(1, -1)])
  await expect(byId(moved)).toHaveAttribute('aria-selected', 'true')
  await byId(moved).press('ArrowLeft')
  await expect(byId(home)).toHaveAttribute('aria-selected', 'true')
  await byId(home).press('ArrowRight')
  await expect(byId(moved)).toHaveAttribute('aria-selected', 'true')
  await expect.poll(scrollLeft).toBe(0)
  const firstTab = expectDefined(await byId(moved).boundingBox(), 'first document tab')
  const visibleRow = expectDefined(await row.boundingBox(), 'visible document strip')
  expect(firstTab.x).toBeGreaterThanOrEqual(visibleRow.x)
  expect(firstTab.x + firstTab.width).toBeLessThanOrEqual(visibleRow.x + visibleRow.width)
})
