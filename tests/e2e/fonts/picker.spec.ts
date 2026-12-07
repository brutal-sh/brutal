import { readFile } from 'node:fs/promises'

import { expect, test, type Page } from '@playwright/test'

import { CanvasHelper } from '#tests/helpers/canvas'
import { mockGoogleFonts } from '#tests/helpers/fonts/google'
import { testPath } from '#tests/helpers/paths'

async function openTypographyForText(page: Page) {
  await page.goto('/')
  const canvas = new CanvasHelper(page)
  await canvas.waitForInit()

  return page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const id = store.createShape('TEXT', 120, 120, 240, 40)
    store.updateNode(id, { text: 'Font picker smoke' })
    store.select([id])
    return id
  })
}

async function openFontPicker(page: Page) {
  await page.getByTestId('font-picker-trigger').click()
}

async function searchFonts(page: Page, query: string) {
  await page.getByRole('combobox', { name: 'Search fonts…' }).fill(query)
}

test('font picker selects local fonts without browser web-font access', async ({ page }) => {
  const fonts = await mockGoogleFonts(page)
  const bytes = await readFile(testPath('fixtures', 'fonts', 'NotoSansCJK-Test.otf'))
  const family = 'Noto Sans CJK SC'
  await page.addInitScript(
    ({ family, bytes }) => {
      Object.defineProperty(window, 'queryLocalFonts', {
        configurable: true,
        value: async () => [
          {
            family,
            fullName: 'Noto Sans CJK SC Regular',
            postscriptName: 'NotoSansCJKsc-Regular',
            style: 'Regular',
            blob: async () => new Blob([Uint8Array.from(bytes)], { type: 'font/otf' })
          }
        ]
      })
    },
    { family, bytes: [...bytes] }
  )

  const textId = await openTypographyForText(page)
  await openFontPicker(page)
  await searchFonts(page, family)

  await expect(page.getByTestId('font-picker-item').filter({ hasText: family })).toBeVisible()
  await page.getByTestId('font-picker-item').filter({ hasText: family }).click()

  await expect(page.getByTestId('font-picker-trigger')).toContainText(family)
  await expect
    .poll(async () =>
      page.evaluate((id) => {
        const store = window.openPencil?.getStore?.()
        const node = store?.graph.getNode(id)
        return node?.type === 'TEXT' ? node.fontFamily : null
      }, textId)
    )
    .toBe(family)
  await expect
    .poll(() =>
      page.evaluate(
        (name) =>
          [...document.fonts].some((face) => face.family === name && face.status === 'loaded'),
        family
      )
    )
    .toBe(true)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.getByTestId('font-picker-trigger')).toContainText('Inter')
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect(page.getByTestId('font-picker-trigger')).toContainText(family)
  expect(fonts.counts).toEqual({ metadata: 0, previews: 0 })
})

test('font picker keeps bundled fonts when local and web fonts are unavailable', async ({
  page
}) => {
  const fonts = await mockGoogleFonts(page)
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'queryLocalFonts')
  })

  await openTypographyForText(page)
  await openFontPicker(page)
  await searchFonts(page, 'Inter')

  await expect(
    page.getByTestId('font-picker-item').filter({ hasText: /^Interbundled$/ })
  ).toBeVisible()
  await expect(
    page.getByTestId('font-picker-item').filter({ hasText: 'OpenPencil Google Font' })
  ).toHaveCount(0)
  expect(fonts.counts.metadata).toBe(0)
})

test('font picker keeps bundled fonts when local font permission is rejected', async ({ page }) => {
  const fonts = await mockGoogleFonts(page)
  await page.addInitScript(() => {
    Object.defineProperty(window, 'queryLocalFonts', {
      configurable: true,
      value: async () => {
        throw new Error('denied')
      }
    })
  })

  await openTypographyForText(page)
  await openFontPicker(page)
  await searchFonts(page, 'Inter')

  await expect(
    page.getByTestId('font-picker-item').filter({ hasText: /^Interbundled$/ })
  ).toBeVisible()
  await expect(
    page.getByTestId('font-picker-item').filter({ hasText: 'OpenPencil Google Font' })
  ).toHaveCount(0)
  expect(fonts.counts.metadata).toBe(0)
})

test('font picker keeps bundled Inter available when local and Google fonts are unavailable', async ({
  page
}) => {
  await mockGoogleFonts(page, [])
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'queryLocalFonts')
  })

  await openTypographyForText(page)
  await openFontPicker(page)
  await searchFonts(page, 'Inter')

  await expect(
    page.getByTestId('font-picker-item').filter({ hasText: /^Interbundled$/ })
  ).toBeVisible()
})
