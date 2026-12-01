import { strict as assert } from 'node:assert'
import { createServer } from 'node:http'

import { ensureNativeEditorReady } from '#tests/helpers/tauri/editor-snapshot'
import { invokeNative } from '#tests/helpers/tauri/invoke'

describe('compact native browser preview', () => {
  it('opens from Home at the minimum size and retains the page when the window widens', async () => {
    const originalWindow = await browser.getWindowSize()
    let visits = 0
    const server = createServer((request, response) => {
      if (request.url === '/fixture') visits++
      response.writeHead(200, { 'Content-Type': 'text/html' })
      response.end('<!doctype html><title>Compact preview QA</title><p>Local preview</p>')
    })
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve)
    })
    try {
      await ensureNativeEditorReady()
      const location = server.address()
      assert.ok(location && typeof location !== 'string')
      const url = `http://127.0.0.1:${location.port}/fixture`
      const scale = await browser.execute(() => devicePixelRatio)
      const resize = async (width: number, height: number) => {
        await browser.setWindowSize(Math.round(width * scale), Math.round(height * scale))
        await browser.waitUntil(
          () => browser.execute((expected) => innerWidth === expected, width),
          { timeoutMsg: `Native viewport did not reach ${width} logical points` }
        )
      }
      await resize(560, 400)
      assert.equal(await browser.execute(() => innerHeight), 400)
      await (await $('[role="tab"][aria-label="Home"]')).click()
      await (await $('button=Import from browser')).click()

      const address = await $('input[aria-label="Web address"]')
      await address.waitForDisplayed()
      await browser.execute((target) => {
        const input = document.querySelector<HTMLInputElement>('input[aria-label="Web address"]')
        if (!input?.form) throw new Error('Missing browser address form')
        input.value = target
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.form.requestSubmit()
      }, url)
      const loaded = async () => {
        const status = await invokeNative<{ url: string; loading: boolean } | null>(
          'browser_preview_status'
        )
        return status?.url === url && !status.loading
      }
      await browser.waitUntil(loaded, { timeoutMsg: 'Compact browser did not load the local page' })

      const close = await $('button[aria-label="Close browser preview"]')
      const reachClose = async () => {
        await close.waitForDisplayed()
        await browser.waitUntil(() =>
          browser.execute(() => {
            const button = document.querySelector('button[aria-label="Close browser preview"]')
            const rect = button?.getBoundingClientRect()
            return Boolean(
              rect &&
              button?.contains(
                document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
              )
            )
          })
        )
      }

      for (const [width, height] of [
        [768, 520],
        [1024, 640]
      ] as const) {
        await resize(width, height)
        await browser.waitUntil(loaded)
        await reachClose()
      }
      await (await $('button[aria-label="Coding Mode"]')).click()
      const exitCodingMode = await $('button[aria-label="Exit Coding Mode"]')
      await exitCodingMode.waitForDisplayed()
      await reachClose()
      await exitCodingMode.click()
      await (await $('button[aria-label="Coding Mode"]')).waitForDisplayed()

      await resize(560, 400)
      await browser.waitUntil(loaded)
      await reachClose()
      assert.equal(visits, 1)

      await close.click()
      await (await $('[data-test-id="browser-preview-dock"]')).waitForDisplayed({ reverse: true })
      await (await $('[data-test-id="browser-preview-open"]')).waitForDisplayed()
    } finally {
      server.close()
      await browser.setWindowSize(originalWindow.width, originalWindow.height)
    }
  })
})
