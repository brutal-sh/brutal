import { expect, test } from '@playwright/test'

const levels = [
  { label: 'Off', level: 'off', filled: 0 },
  { label: 'Minimal', level: 'minimal', filled: 1 },
  { label: 'Low', level: 'low', filled: 2 },
  { label: 'Medium', level: 'medium', filled: 3 },
  { label: 'High', level: 'high', filled: 4 },
  { label: 'Extra high', level: 'xhigh', filled: 5 },
  { label: 'Default', level: 'default', filled: 0 }
] as const

test('shows the chosen effort in the composer and in each menu option', async ({ page }) => {
  await page.goto('/iframe.html?id=app-chat-playground--conversations&viewMode=story')
  const trigger = page.getByRole('combobox', { name: /^Thinking level:/ })
  const indicator = trigger.locator('[data-slot="thinking-meter"]')
  await expect(indicator).toHaveAttribute('data-level', 'default')

  for (const { label, level, filled } of levels) {
    await trigger.click()
    const option = page.getByRole('option', { name: label, exact: true })
    const optionIndicator = option.locator('[data-slot="thinking-meter"]')
    await expect(optionIndicator).toBeVisible()
    await expect(optionIndicator.locator('[data-filled="true"]')).toHaveCount(filled)
    await option.click()
    await expect(trigger).toHaveAccessibleName(`Thinking level: ${label}`)
    await expect(indicator).toHaveAttribute('data-level', level)
    await expect(indicator.locator('[data-filled="true"]')).toHaveCount(filled)
  }
})
