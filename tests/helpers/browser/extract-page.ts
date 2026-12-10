import { randomUUID } from 'node:crypto'

import type { Page } from '@playwright/test'

import { validateExtractedPage } from '@/app/browser-preview/dom/schema'

import { expect } from '#tests/e2e/fixtures'

import { extractScript } from './extract-script'

export async function readFixture(page: Page, body: string, macOS = false) {
  const route = '/editable-visibility-fixture'
  await page.route(`**${route}`, (request) =>
    request.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><title>Visibility fixture</title>
      <style>summary{display:block}iframe{width:60px;height:30px}</style>${body}`
    })
  )
  await page.goto(route)
  return readCurrentPage(page, macOS)
}

export async function readCurrentPage(page: Page, macOS = false) {
  const requestId = randomUUID()
  const raw: unknown = await page.evaluate(
    `(${extractScript})(${JSON.stringify(requestId)}, false, 'extract', location.href, ${macOS})`
  )
  return validateExtractedPage(raw, requestId, page.url())
}

export async function readPreparedPage(page: Page) {
  const requestId = randomUUID()
  const run = (phase: string) =>
    page.evaluate<unknown>(
      `(${extractScript})(${JSON.stringify(requestId)},false,${JSON.stringify(phase)},${JSON.stringify(page.url())})`
    )
  const prepared = await run('prepare')
  if (typeof prepared === 'object' && prepared && 'pendingImages' in prepared) {
    await expect.poll(() => run('status')).toMatchObject({ pendingImages: false })
    return validateExtractedPage(await run('finish'), requestId, page.url())
  }
  return validateExtractedPage(prepared, requestId, page.url())
}
