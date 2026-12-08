import { expect, test } from '@playwright/test'

import { routeModelCatalog } from '#tests/helpers/chat/catalog'
import { ChatHarness } from '#tests/helpers/chat/harness'
import { injectMockChatTransport } from '#tests/helpers/chat/transport'
import {
  canvasBrowserFixtureAddress,
  openBrowserFixture
} from '#tests/helpers/tauri/browser/canvas-preview'

test('a chat link chooses a browser destination in its own document', async ({ page }) => {
  await routeModelCatalog(page)
  const { actions, finishInitialLoad } = await openBrowserFixture(page, undefined, true)
  const newDesign = page.getByRole('button', { name: 'New design', exact: true }).first()
  await newDesign.click()
  await expect(
    page.getByTestId('canvas-element').and(page.locator('[data-ready="1"]'))
  ).toBeVisible()
  await injectMockChatTransport(page)
  const chat = new ChatHarness(page)
  await chat.configureOpenRouter('test-only-key')

  const address = new URL('/owned-guide.html?tab=overview', canvasBrowserFixtureAddress).href
  const secondAddress = new URL('/owned-guide.html?tab=details', canvasBrowserFixtureAddress).href
  await chat.submit(`Open [the local guide](${address}) or [the details](${secondAddress}).`)
  const link = chat.assistantMessage().getByRole('link', { name: 'the local guide' })
  await expect(link).toBeVisible()
  const dialog = page.getByRole('dialog', { name: 'Open link', exact: true })

  await link.focus()
  await link.press('Enter')
  await expect(dialog.getByText(address, { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(link).toBeFocused()
  expect(
    actions.filter(
      ({ command }) =>
        command === 'canvas_browser_sync' ||
        command === 'browser_preview_open' ||
        command === 'open_external_url'
    )
  ).toEqual([])

  await link.click()
  await dialog.getByRole('button', { name: 'Open in system browser', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(actions).toContainEqual({ command: 'open_external_url', args: { url: address } })

  await link.click()
  await dialog.getByRole('button', { name: 'Open in browser sidebar', exact: true }).click()
  await expect
    .poll(() =>
      actions.some(
        ({ command, args }) =>
          command === 'browser_preview_open' && JSON.stringify(args).includes(address)
      )
    )
    .toBe(true)
  const dock = page.getByRole('region', { name: 'Browser preview', exact: true })
  await expect(dock.getByRole('textbox', { name: 'Web address' })).toHaveValue(/\?tab=overview$/)
  await chat.assistantMessage().getByRole('link', { name: 'the details' }).click()
  await dialog.getByRole('button', { name: 'Open in browser sidebar', exact: true }).click()
  await expect
    .poll(() => actions.findLast(({ command }) => command === 'browser_preview_open')?.args)
    .toMatchObject({ url: secondAddress })
  await expect(dock.getByRole('textbox', { name: 'Web address' })).toHaveValue(/\?tab=details$/)
  await page.getByRole('button', { name: 'Close browser preview', exact: true }).click()

  finishInitialLoad()
  await link.click()
  await dialog.getByRole('button', { name: 'Open on canvas', exact: true }).click()
  await expect
    .poll(() =>
      actions.some(
        ({ command, args }) =>
          command === 'canvas_browser_sync' && JSON.stringify(args).includes(address)
      )
    )
    .toBe(true)
  const canvasBrowser = page
    .getByText(`Browser · ${new URL(address).origin}`, { exact: true })
    .first()
  await expect(link).toBeVisible()
  await expect(canvasBrowser).toBeVisible()

  const sourceTab = page.getByRole('tab', { name: 'Untitled Unsaved changes', exact: true })
  const otherTab = page.getByRole('tab', { name: 'Untitled', exact: true })
  await newDesign.click()
  await expect(sourceTab).toHaveAttribute('aria-selected', 'false')
  await expect(otherTab).toHaveAttribute('aria-selected', 'true')
  await expect(canvasBrowser).toHaveCount(0)
  await expect(link).toHaveCount(0)

  await sourceTab.click()
  await expect(canvasBrowser).toBeVisible()
  await expect(link).toBeVisible()
})
