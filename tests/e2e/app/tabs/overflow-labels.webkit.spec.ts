import type * as AppTabs from '@/app/tabs'

import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'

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
})
