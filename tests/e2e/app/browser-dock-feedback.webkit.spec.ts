import { expect, test } from '@playwright/test'

import {
  canvasBrowserFixtureAddress as address,
  openBrowserFixture
} from '#tests/helpers/tauri/browser/canvas-preview'

test('restores the dock page after switching tabs and clears it on explicit close', async ({
  page
}) => {
  const { actions } = await openBrowserFixture(page, undefined, true)
  const home = page.getByTestId('recent-files-home')
  await home.getByRole('button', { name: 'Import from browser' }).click()
  const dock = page.getByRole('region', { name: 'Browser preview', exact: true })
  await expect(dock).toBeVisible()
  const documentTab = page.getByRole('tab', { name: /untitled/i }).first()
  await expect(documentTab).toHaveAttribute('aria-selected', 'true')
  await page.setViewportSize({ width: 560, height: 400 })
  const addressField = dock.getByRole('textbox', { name: 'Web address' })
  await addressField.fill(address)
  await addressField.press('Enter')
  await expect
    .poll(() => actions.filter(({ command }) => command === 'browser_preview_open'))
    .toHaveLength(1)
  await expect(dock.getByRole('alert')).toContainText('Browsing history could not be connected')
  const beforeClose = actions.length
  await dock
    .getByRole('button', { name: 'Close browser preview', exact: true })
    .click({ timeout: 3500 })
  await expect(dock).toBeHidden()
  await expect
    .poll(() => actions.slice(beforeClose))
    .toContainEqual(
      expect.objectContaining({
        command: 'browser_preview_action',
        args: expect.objectContaining({ action: 'suspend', dockSession: expect.any(String) })
      })
    )

  await page.getByRole('tab', { name: 'Home', exact: true }).click()
  await expect(home).toBeVisible()
  await home.getByRole('button', { name: 'New design', exact: true }).first().click()
  const toggleDock = page.getByRole('button', { name: 'Browser preview', exact: true })
  await toggleDock.click()
  await expect(addressField).toHaveValue('')
  await documentTab.click()
  await expect(documentTab).toHaveAttribute('aria-selected', 'true')
  await expect(dock).toBeHidden()
  await expect(page.getByTestId('canvas-element')).toBeVisible()

  await toggleDock.click()
  await expect
    .poll(() => actions.filter(({ command }) => command === 'browser_preview_open'))
    .toHaveLength(2)
  await expect(addressField).toHaveValue(/127\.0\.0\.1:62832/)
  const clearPage = dock.getByRole('button', { name: 'Close this page', exact: true })
  await expect(clearPage).toBeEnabled()
  await clearPage.click()
  await expect(addressField).toHaveValue('')
  await page.getByRole('tab', { name: 'Home', exact: true }).click()
  await documentTab.click()
  await toggleDock.click()
  await expect(addressField).toHaveValue('')
  await expect(clearPage).toBeHidden()
  expect(actions.filter(({ command }) => command === 'browser_preview_open')).toHaveLength(2)
})

test('shows a failed navigation inside the dock and leaves Reload usable', async ({ page }) => {
  const { actions, failDockNavigation } = await openBrowserFixture(page, undefined, true)
  await page
    .getByTestId('recent-files-home')
    .getByRole('button', { name: 'Import from browser' })
    .click()
  const dock = page.getByRole('region', { name: 'Browser preview', exact: true })
  const addressField = dock.getByRole('textbox', { name: 'Web address' })
  await addressField.fill(address)
  await addressField.press('Enter')
  const importPage = dock.getByRole('button', { name: 'Import editable page' })
  await expect(importPage).toBeEnabled()

  failDockNavigation()
  await page.clock.runFor(1000)
  const warning = dock.getByRole('alert').filter({ hasText: 'Could not load this page' })
  await expect(warning).toBeVisible()
  await expect(importPage).toBeDisabled()
  await expect(dock.getByRole('button', { name: 'Close browser preview' })).toBeEnabled()
  await dock.getByRole('button', { name: 'Reload', exact: true }).click()
  await expect(warning).toBeHidden()
  await expect(importPage).toBeEnabled()
  expect(actions).toContainEqual(
    expect.objectContaining({
      command: 'browser_preview_action',
      args: expect.objectContaining({ action: 'reload' })
    })
  )
})
