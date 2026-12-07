import { expect, test } from '@playwright/test'

import type * as ShellUI from '@/app/shell/ui'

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

test('keeps the dock address focused while moving between wide and compact layouts', async ({
  page
}) => {
  const { actions } = await openBrowserFixture(page, undefined, true)
  await page
    .getByTestId('recent-files-home')
    .getByRole('button', { name: 'Import from browser' })
    .click()
  const dock = page.getByRole('region', { name: 'Browser preview', exact: true })
  const field = dock.getByRole('textbox', { name: 'Web address' })
  await field.fill(address)
  await field.evaluate((input) => {
    if (!(input instanceof HTMLInputElement)) throw new Error('Missing address field')
    input.setSelectionRange(7, 16, 'backward')
  })

  for (const [width, height] of [
    [560, 400],
    [1024, 640]
  ]) {
    await page.setViewportSize({ width, height })
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
    await expect(field).toBeFocused()
    await expect(field).toHaveValue(address)
    expect(
      await field.evaluate((input) => {
        if (!(input instanceof HTMLInputElement)) throw new Error('Missing address field')
        return [input.selectionStart, input.selectionEnd, input.selectionDirection]
      })
    ).toEqual([7, 16, 'backward'])
  }

  expect(actions.filter(({ command }) => command === 'browser_preview_open')).toHaveLength(0)
  await field.press('Enter')
  await expect
    .poll(() => actions.filter(({ command }) => command === 'browser_preview_open'))
    .toHaveLength(1)
})

test('retries a deferred native dock layout without navigating', async ({ page }) => {
  const { actions, deferDockLayouts } = await openBrowserFixture(page, undefined, true)
  await page.getByRole('button', { name: 'Import from browser' }).click()
  const dock = page.getByRole('region', { name: 'Browser preview', exact: true })
  const field = dock.getByRole('textbox', { name: 'Web address' })
  await field.fill(address)
  await field.press('Enter')
  await expect(dock.getByRole('button', { name: 'Reload', exact: true })).toBeEnabled()
  const compactLayouts = () =>
    actions.filter(({ command, args }) => {
      if (command !== 'browser_preview_layout' || !args || typeof args !== 'object') return false
      if (!('bounds' in args) || !args.bounds || typeof args.bounds !== 'object') return false
      return (
        'width' in args.bounds && typeof args.bounds.width === 'number' && args.bounds.width > 500
      )
    })
  const now = await page.evaluate(() => Date.now())
  await page.clock.pauseAt(new Date(now + 1000))
  const warning = 'The native window is still resizing.'
  const allowLayout = deferDockLayouts(warning)
  await page.setViewportSize({ width: 560, height: 400 })
  await page.clock.runFor(64)
  await expect.poll(() => compactLayouts().length).toBeGreaterThan(0)

  const beforeRecovery = compactLayouts().length
  allowLayout()
  await page.clock.runFor(250)
  await expect.poll(() => compactLayouts().length).toBeGreaterThan(beforeRecovery)
  expect(compactLayouts().at(-1)?.args).toEqual(compactLayouts()[beforeRecovery - 1]?.args)
  await expect(dock.getByRole('alert').filter({ hasText: warning })).toBeHidden()
  await expect(field).toHaveValue(/127\.0\.0\.1:62832/)
  expect(actions.filter(({ command }) => command === 'browser_preview_open')).toHaveLength(1)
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

  const failedAddress = new URL('/retry-me', address).href
  failDockNavigation(failedAddress)
  await page.clock.runFor(1000)
  const warning = dock.getByRole('alert').filter({ hasText: 'Could not load this page' })
  await expect(warning).toBeVisible()
  await expect(addressField).toHaveValue(/\/retry-me$/)
  await expect(importPage).toBeDisabled()
  await expect(dock.getByRole('button', { name: 'Close browser preview' })).toBeEnabled()
  await dock.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(warning).toBeHidden()
  await expect(addressField).not.toHaveValue(/\/retry-me$/)
  await expect(importPage).toBeEnabled()

  failDockNavigation(failedAddress)
  await page.clock.runFor(1000)
  await expect(warning).toBeVisible()
  await dock.getByRole('button', { name: 'Reload', exact: true }).click()
  await expect(warning).toBeHidden()
  await expect(addressField).toHaveValue(/\/retry-me$/)
  await expect(importPage).toBeEnabled()
  expect(actions).toContainEqual(
    expect.objectContaining({
      command: 'browser_preview_action',
      args: expect.objectContaining({ action: 'reload' })
    })
  )
})

test('shows the height hint above the live browser and restores the page on leave', async ({
  page
}) => {
  const { actions } = await openBrowserFixture(page, undefined, true)
  await page.getByRole('button', { name: 'Import from browser' }).click()
  const dock = page.getByRole('region', { name: 'Browser preview', exact: true })
  const field = dock.getByRole('textbox', { name: 'Web address' })
  await field.fill(address)
  await field.press('Enter')
  const grip = dock.getByRole('separator', { name: 'Browser import height' })
  await expect(grip).toHaveAttribute('aria-disabled', 'false')
  const nativeLayout = () => actions.filter(({ command }) => command === 'browser_preview_layout')
  const visibleBounds = { bounds: expect.objectContaining({ width: expect.any(Number) }) }
  await expect.poll(() => nativeLayout().at(-1)?.args).toMatchObject(visibleBounds)

  await grip.hover()
  await page.clock.runFor(450)
  const hint = page.getByRole('tooltip')
  await expect(hint).toBeVisible()
  await expect.poll(() => nativeLayout().at(-1)?.args).toEqual({ bounds: null })
  const backdrop = dock.locator('[data-slot="browser-backdrop"]')
  await expect(backdrop).toBeVisible()

  await page.mouse.move(8, 8)
  await expect(hint).toBeHidden()
  await expect.poll(() => nativeLayout().at(-1)?.args).toMatchObject(visibleBounds)
  await expect(backdrop).toBeHidden()
  expect(actions.filter(({ command }) => command === 'browser_preview_open')).toHaveLength(1)
})

test('keeps global notifications readable over a live browser without reloading it', async ({
  page
}) => {
  const { actions } = await openBrowserFixture(page, undefined, true)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page
    .getByTestId('recent-files-home')
    .getByRole('button', { name: 'Import from browser' })
    .click()
  const dock = page.getByRole('region', { name: 'Browser preview', exact: true })
  const input = dock.getByRole('textbox', { name: 'Web address' })
  await input.fill(address)
  await input.press('Enter')
  await expect(dock.getByRole('button', { name: 'Reload', exact: true })).toBeEnabled()
  const surface = dock.getByTestId('browser-preview-surface')
  await expect(surface).toBeVisible()
  const notify = (message: string) =>
    page.evaluate(
      async ({ path, message }) => {
        const { toast } = (await import(path)) as typeof ShellUI
        toast.error(message)
      },
      { path: '/src/app/shell/ui.ts', message }
    )
  const toast = page.locator('[data-slot="toast"]')
  const nativeLayout = () => actions.filter(({ command }) => command === 'browser_preview_layout')
  await expect
    .poll(() => nativeLayout().at(-1)?.args)
    .toMatchObject({
      bounds: expect.objectContaining({ width: expect.any(Number) })
    })

  const beforeShortNotice = actions.length
  await notify('Short notice')
  await expect(toast).toBeVisible()
  const close = toast.getByRole('button', { name: 'Close', exact: true })
  await close.click()
  await expect(toast).toBeHidden()
  expect(actions.slice(beforeShortNotice)).not.toContainEqual({
    command: 'browser_preview_layout',
    args: { bounds: null }
  })
  expect(nativeLayout().at(-1)?.args).toMatchObject({
    bounds: expect.objectContaining({ width: expect.any(Number) })
  })

  await notify('Save error. An unsupported text feature prevented writing the file. '.repeat(16))
  await expect(toast).toBeVisible()
  const notification = await toast.boundingBox()
  const dockPage = await surface.boundingBox()
  expect(notification).not.toBeNull()
  expect(dockPage).not.toBeNull()
  if (!notification || !dockPage) throw new Error('Missing notification or browser geometry')
  expect(notification.x + notification.width).toBeGreaterThan(dockPage.x)
  expect(notification.y + notification.height).toBeGreaterThan(dockPage.y)
  await expect.poll(() => nativeLayout().at(-1)?.args).toEqual({ bounds: null })
  const backdrop = dock.locator('[data-slot="browser-backdrop"]')
  await expect(backdrop).toBeVisible()
  await close.click()
  await expect(toast).toBeHidden()
  await expect
    .poll(() => nativeLayout().at(-1)?.args)
    .toMatchObject({
      bounds: expect.objectContaining({ width: expect.any(Number) })
    })
  await expect(backdrop).toBeHidden()
  expect(actions.filter(({ command }) => command === 'browser_preview_open')).toHaveLength(1)
})

test('keeps editable import diagnostics available without covering the live dock', async ({
  page
}) => {
  const { actions } = await openBrowserFixture(page, undefined, true)
  await page.getByRole('button', { name: 'Import from browser' }).click()
  const dock = page.getByRole('region', { name: 'Browser preview', exact: true })
  const addressField = dock.getByRole('textbox', { name: 'Web address' })
  await addressField.fill(address)
  await addressField.press('Enter')

  const importPage = dock.getByRole('button', { name: 'Import editable page' })
  await importPage.click()
  const warning = dock
    .getByRole('alert')
    .filter({ hasText: 'Editable import cannot preserve this page yet' })
  const details = warning.getByRole('button', { name: 'Details' })
  const diagnostic = warning.getByText('Generated ::after content is not supported yet.', {
    exact: false
  })
  await expect(warning).toBeVisible()
  await expect(details).toHaveAttribute('aria-expanded', 'false')
  await expect(diagnostic).toBeHidden()
  await details.click()
  await expect(diagnostic).toBeVisible()
  await dock.getByRole('button', { name: 'Screenshot', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Visible Area' })).toBeVisible()
  await page.keyboard.press('Escape')
  await warning.getByRole('button', { name: 'Dismiss' }).click()
  await expect(warning).toBeHidden()
  await expect(addressField).toBeFocused()

  await importPage.click()
  await expect(warning).toBeVisible()
  await expect(details).toHaveAttribute('aria-expanded', 'false')
  expect(actions.filter(({ command }) => command === 'browser_preview_open')).toHaveLength(1)
})
