import { expect, test } from '@playwright/test'

import { CanvasHelper } from '#tests/helpers/canvas'

test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 560, height: 400 } })

test('compact setup starts each step at the top and keeps the connection draft', async ({
  page
}) => {
  await page.goto('/')
  await new CanvasHelper(page).waitForInit()
  const setup = page.getByTestId('ai-setup-dialog')
  const body = setup.locator('[data-slot=dialog-body]')
  const next = setup.getByRole('button', { name: 'Continue' })
  const server = setup.getByRole('checkbox', { name: 'Local model or company server' })
  const url = setup.getByRole('textbox', { name: 'Base URL' })

  await setup.getByRole('button', { name: 'Set up AI' }).click()
  await next.click()
  await server.click()
  await body.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await expect(next).toBeInViewport()
  await next.click()
  await expect(url).toBeInViewport()
  await expect(body).toHaveJSProperty('scrollTop', 0)

  await url.fill('http://localhost:3000/v1')
  await body.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await setup.getByRole('button', { name: 'Back' }).click()
  await expect(server).toBeChecked()
  await expect(body).toHaveJSProperty('scrollTop', 0)
  await next.click()
  await expect(url).toHaveValue('http://localhost:3000/v1')
})
