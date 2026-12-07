import type { Locator } from '@playwright/test'

import type * as AppTabs from '@/app/tabs'

import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'
import { expectDefined } from '#tests/helpers/assert'

const editor = useEditorSetup('/?test')
const names = Array.from(
  { length: 8 },
  (_, index) => `0${index + 1} — Local canvas document for the wide and narrow tab strip`
)

test('overflow tabs reveal their entire filename on hover and keyboard focus', async () => {
  const { page } = editor
  await page.setViewportSize({ width: 583, height: 415 })
  await page.evaluate(async (titles) => {
    const tabsURL = '/src/app/tabs/index.ts'
    const tabs: typeof AppTabs = await import(tabsURL)
    titles.forEach((title, index) => {
      if (index > 0) tabs.createTab()
      tabs.getActiveStore().state.documentName = title
    })
  }, names)

  const current = page.getByRole('tab', { name: names[7], exact: true })
  const previous = page.getByRole('tab', { name: names[6], exact: true })
  const strip = page.locator('[data-slot="document-tab-scroller"]')
  const newTab = page.getByRole('button', { name: 'New design', exact: true })
  const tooltip = page.getByRole('tooltip')

  await expect(current).toHaveAttribute('aria-selected', 'true')
  await expect(strip).toHaveAttribute('data-overflow-start', 'true')
  await current.hover()
  await expect(tooltip).toHaveText(names[7])
  await current.press('ArrowLeft')
  await expect(previous).toBeFocused()
  await expect(previous).toHaveAttribute('aria-selected', 'true')
  await expect(tooltip).toHaveText(names[6])
  await newTab.click({ trial: true })

  await page.setViewportSize({ width: 835, height: 555 })
  await page.locator('[data-slot="tab-bar"]').evaluate((root) => {
    const header = root.parentElement
    if (!header) throw new Error('Workspace header missing')
    root.setAttribute('data-macos', 'true')
    header.dataset.docked = 'true'
    header.style.setProperty('width', '356px', 'important')
  })
  const close = page.getByRole('button', { name: `Close ${names[6]}`, exact: true })
  async function closeFits(button: Locator) {
    const bounds = expectDefined(await strip.boundingBox(), 'tab viewport')
    const box = expectDefined(await button.boundingBox(), 'active Close button')
    return box.x >= bounds.x && box.x + box.width <= bounds.x + bounds.width + 1
  }
  await expect.poll(() => closeFits(close)).toBe(true)
  await close.click()
  await expect(previous).toHaveCount(0)
  await expect(newTab).toBeVisible()

  await page.evaluate(async () => {
    const tabsURL = '/src/app/tabs/index.ts'
    const tabs: typeof AppTabs = await import(tabsURL)
    const { tabs: openTabs, activeTabId } = tabs.useTabsStore()
    for (const tab of openTabs.value) {
      if (!tab.isHome && tab.id !== activeTabId.value) await tabs.closeTab(tab.id)
    }
  })
  const onlyClose = strip.getByTestId('tabbar-close')
  await expect(onlyClose).toHaveCount(1)
  await expect.poll(() => closeFits(onlyClose)).toBe(true)
})
