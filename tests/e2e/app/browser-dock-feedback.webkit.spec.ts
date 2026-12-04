import { expect, test } from '@playwright/test'

import {
  canvasBrowserFixtureAddress as address,
  openBrowserFixture
} from '#tests/helpers/tauri/browser/canvas-preview'

test('closes Home browser import and keeps the editor reachable after switching tabs', async ({
  page
}) => {
  const { actions } = await openBrowserFixture(page, undefined, true)
  const home = page.getByTestId('recent-files-home')
  await home.getByRole('button', { name: 'Import from browser' }).click()
  const dock = page.getByRole('region', { name: 'Browser preview', exact: true })
  await expect(dock).toBeVisible()
  const documentTab = page.getByRole('tab', { name: /untitled/i })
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
    .toContainEqual({
      command: 'browser_preview_action',
      args: { action: 'close' }
    })

  await page.getByRole('tab', { name: 'Home', exact: true }).click()
  await expect(home).toBeVisible()
  await documentTab.click()
  await expect(documentTab).toHaveAttribute('aria-selected', 'true')
  await expect(dock).toBeHidden()
  const canvas = page.getByTestId('canvas-element')
  await expect(canvas).toBeVisible()
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('Editor canvas missing')
  await canvas.click({ position: { x: bounds.width / 2, y: bounds.height / 2 } })
  await expect(canvas).toBeFocused()
})
