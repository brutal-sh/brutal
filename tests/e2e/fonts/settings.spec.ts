import { expect, test, type Page } from '@playwright/test'

import type { setDocumentFonts } from '#core/text/font/document'
import type { FontManager } from '#core/text/fonts'
import type { fontFaceDemand, fontResolver } from '#core/text/resolver'

import { CanvasHelper } from '#tests/helpers/canvas'

async function selectMissingFont(page: Page) {
  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const id = store.createShape('TEXT', 120, 120, 240, 40)
    store.updateNode(id, {
      text: 'Font settings smoke',
      fontFamily: 'Missing Test Sans'
    })
    store.select([id])
  })
}

async function checkFontBanner(page: Page) {
  const tabBar = page.locator('[data-slot="tab-bar"]')
  const tabBarTop = await tabBar.evaluate((element) => element.getBoundingClientRect().top)
  const tabBarBottom = await tabBar.evaluate((element) => element.getBoundingClientRect().bottom)
  const preview = page.getByTestId('editor-start-preview')
  const previewTop = await preview.evaluate((element) => element.getBoundingClientRect().top)

  await selectMissingFont(page)
  const typography = page.getByRole('region', { name: 'Typography' })
  await expect(typography).toBeVisible()
  await expect(
    typography.getByRole('img', { name: /Missing font: Missing Test Sans/ })
  ).toBeVisible()
  const fontBanner = page.getByTestId('font-status-banner')
  await expect(fontBanner).toContainText('1 font face is unavailable or substituted')
  expect(await tabBar.evaluate((element) => element.getBoundingClientRect().top)).toBe(tabBarTop)
  expect(
    await fontBanner.evaluate((element) => element.getBoundingClientRect().top)
  ).toBeGreaterThanOrEqual(tabBarBottom)
  expect(await preview.evaluate((element) => element.getBoundingClientRect().top)).toBe(previewTop)
  await page.getByTestId('font-status-toggle').click()
  await expect(page.getByTestId('font-status-issue')).toContainText(
    'Missing Test Sans Regular → Inter'
  )
  expect(await tabBar.evaluate((element) => element.getBoundingClientRect().top)).toBe(tabBarTop)
  expect(await preview.evaluate((element) => element.getBoundingClientRect().top)).toBe(previewTop)
  const bannerBottom = await fontBanner.evaluate(
    (element) => element.getBoundingClientRect().bottom
  )
  const sidebarToggleTop = await page
    .getByRole('button', { name: 'Toggle sidebar' })
    .evaluate((element) => element.getBoundingClientRect().top)
  expect(sidebarToggleTop - bannerBottom).toBeGreaterThanOrEqual(0)
  expect(sidebarToggleTop - bannerBottom).toBeLessThan(24)
  await page.getByTestId('font-status-select').click()
  await expect(page.getByTestId('font-status-banner')).toBeVisible()
  const selected = await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    return store ? [...store.state.selectedIds] : []
  })
  expect(selected).toHaveLength(1)
  return typography
}

test('the font settings gear opens Settings › Fonts without desktop-only cache actions', async ({
  page
}) => {
  await page.goto('/')
  const canvas = new CanvasHelper(page)
  await canvas.waitForInit()
  const typography = await checkFontBanner(page)
  const fontSettings = page.getByRole('button', { name: 'Font settings' })
  await expect(fontSettings).toHaveAttribute('data-test-id', 'font-settings-trigger')
  await fontSettings.hover()
  await expect(page.locator('[role=tooltip]').filter({ hasText: 'Font settings' })).toBeVisible()
  await fontSettings.click()
  await expect(page.locator('[role=tooltip]').filter({ hasText: 'Font settings' })).toHaveCount(0)

  const panel = page.getByTestId('font-settings-panel')
  await expect(panel).toBeVisible()
  await expect(page.getByTestId('settings-section-fonts')).toHaveAttribute('aria-selected', 'true')
  await expect(panel.getByText('Allow browser access to local fonts')).toBeVisible()
  await expect(page.getByTestId('font-settings-request-access')).toBeVisible()
  const online = panel.getByRole('switch', { name: 'Online fonts', exact: true })
  const provider = (name: string) => panel.getByRole('switch', { name, exact: true })
  await expect(online).toBeChecked()
  await expect(provider('Google Fonts')).toBeChecked()
  await expect(provider('Fontsource')).toBeChecked()
  await expect(provider('Bunny Fonts')).not.toBeChecked()
  await expect(provider('Fontshare')).not.toBeChecked()
  await online.click()
  await expect(online).not.toBeChecked()
  await expect(provider('Google Fonts')).toBeDisabled()
  await online.click()
  await expect(online).toBeChecked()
  await expect(page.getByTestId('font-settings-download-fallbacks')).toHaveCount(0)
  await expect(page.getByTestId('font-settings-refresh-cache')).toHaveCount(0)
  await expect(page.getByTestId('font-settings-clear-cache')).toHaveCount(0)
  await expect(page.getByText('Download CJK and Arabic fallbacks')).toHaveCount(0)

  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(typography).toBeVisible()
})

async function installDelayedFont(page: Page) {
  await page.evaluate(async () => {
    const textModuleURL = '/packages/core/src/text/index.ts'
    const text: {
      fontManager: FontManager
      fontResolver: typeof fontResolver
      fontFaceDemand: typeof fontFaceDemand
    } = await import(textModuleURL)
    const { fontManager } = text
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor did not initialize')
    const family = 'Brutal QA Delayed Font'
    const load = Promise.withResolvers<null>()
    fontManager.setOnlineFontProviders({
      google: false,
      fontsource: false,
      bunny: false,
      fontshare: false
    })
    fontManager.setHostFontLoader((name) =>
      name === family ? load.promise : Promise.resolve(null)
    )
    void text.fontResolver.demand(text.fontFaceDemand(family, 'Regular'))
    const id = store.createShape('TEXT', 20, 20, 250, 40)
    store.updateNode(id, { text: 'Font notice fixture', fontFamily: family })
    const url = '/packages/core/src/text/font/document/index.ts'
    const fonts: { setDocumentFonts: typeof setDocumentFonts } = await import(url)
    // An empty face list means this document declared a font file that could not be read.
    const setLinked = (linked: boolean) => {
      fonts.setDocumentFonts(store.graph, new Map(linked ? [[family.toLowerCase(), []]] : []))
      store.updateNode(id, { name: linked ? 'Linked font fixture' : 'Host font fixture' })
    }
    document.addEventListener('qa:missing-link', () => setLinked(true), { once: true })
    document.addEventListener('qa:remove-link', () => setLinked(false), { once: true })
    document.addEventListener('qa:settle-font', () => load.resolve(null), { once: true })
  })
}

test('the font banner waits for a requested face to settle', async ({ page }) => {
  await page.goto('/?test')
  await new CanvasHelper(page).waitForInit()
  await installDelayedFont(page)

  const banner = page.getByTestId('font-status-banner')
  try {
    await expect(banner).toBeHidden({ timeout: 1_000 })
    await page.evaluate(() => document.dispatchEvent(new Event('qa:missing-link')))
    await expect(banner).toBeVisible({ timeout: 1_000 })
    await page.evaluate(() => document.dispatchEvent(new Event('qa:remove-link')))
    await expect(banner).toBeHidden({ timeout: 1_000 })
  } finally {
    await page.evaluate(() => document.dispatchEvent(new Event('qa:settle-font')))
  }
  await expect(banner).toBeVisible()
  await page.getByTestId('font-status-toggle').click()
  await expect(page.getByTestId('font-status-issue')).toContainText('Brutal QA Delayed Font')
})
