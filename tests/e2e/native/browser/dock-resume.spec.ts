import { strict as assert } from 'node:assert'
import { createServer } from 'node:http'

import { ensureNativeEditorReady } from '#tests/helpers/tauri/editor-snapshot'
import { invokeNative } from '#tests/helpers/tauri/invoke'

type DockStatus = {
  url: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
}

async function clickDockControl(selector: string) {
  await browser.waitUntil(
    () =>
      browser.execute((selector) => {
        const button = document.querySelector<HTMLButtonElement>(selector)
        if (!button || button.disabled) return false
        button.click()
        return true
      }, selector),
    { timeoutMsg: `Unavailable control: ${selector}` }
  )
}

async function waitForPage(url: string) {
  await browser.waitUntil(
    async () => {
      const status = await invokeNative<DockStatus | null>('browser_preview_status')
      return status?.url === url && !status.loading
    },
    { timeoutMsg: `The dock did not finish loading ${url}` }
  )
}

async function submitAddress(address: string) {
  await $('input[aria-label="Web address"]').waitForEnabled()
  await browser.execute((address) => {
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Web address"]')
    if (!input?.form) throw new Error('Missing dock address form')
    input.value = address
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.form.requestSubmit()
  }, address)
  await waitForPage(address)
}

it('restores a scrolled dock page and its native history, then clears both on page close', async function () {
  if (process.platform !== 'darwin') this.skip()

  const offset = 740
  const reportedScroll = new Map<number, number>()
  let visits = 0
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (path.pathname === '/report') {
      reportedScroll.set(Number(path.searchParams.get('visit')), Number(path.searchParams.get('y')))
      response.end()
      return
    }
    const visit = path.pathname === '/second' ? ++visits : 0
    response.writeHead(200, {
      'Content-Type': 'text/html',
      'Cache-Control': 'no-store'
    })
    response.end(`<!doctype html><title>Dock resume fixture</title><body style="height:6000px">
      <script>
      if (${visit} > 0) {
        const report = () => fetch('/report?visit=${visit}&y=' + Math.round(scrollY));
        addEventListener('scroll', report);
        addEventListener('load', () => {
          if (${visit} === 1) window.scrollTo(0, ${offset});
          requestAnimationFrame(report);
        });
      }
      </script>`)
  })
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing dock fixture address')
    const origin = `http://127.0.0.1:${address.port}`
    const first = `${origin}/first`
    const second = `${origin}/second`
    const openDock = '[data-test-id="browser-preview-open"]'
    const closeDock = 'button[aria-label="Close browser preview"]'
    const closePage = 'button[aria-label="Close this page"]'

    await ensureNativeEditorReady()
    await clickDockControl(openDock)
    await submitAddress(first)
    await submitAddress(second)
    await browser.waitUntil(() => reportedScroll.get(1) === offset)
    assert.equal((await invokeNative<DockStatus>('browser_preview_status')).canGoBack, true)
    await clickDockControl(closeDock)
    await browser.waitUntil(async () => (await invokeNative('browser_preview_status')) === null)

    await clickDockControl(openDock)
    await waitForPage(second)
    await browser
      .waitUntil(() => visits >= 2 && reportedScroll.get(visits) === offset, {
        timeout: 5000,
        timeoutMsg: 'The new native page load did not restore the scroll position'
      })
      .catch(async (error: unknown) => {
        const status = await invokeNative<DockStatus>('browser_preview_status')
        throw new Error(
          `Dock did not restore scroll. Visits: ${visits}. Offsets: ${JSON.stringify([...reportedScroll])}. Back: ${status.canGoBack}.`,
          { cause: error }
        )
      })
    await clickDockControl('button[aria-label="Back"]')
    await waitForPage(first)
    await clickDockControl('button[aria-label="Forward"]')
    await waitForPage(second)
    const previousVisits = visits

    await clickDockControl(closePage)
    await browser.waitUntil(async () => (await invokeNative('browser_preview_status')) === null)
    await submitAddress(second)
    await browser.waitUntil(() => visits > previousVisits && reportedScroll.get(visits) === 0)
    assert.equal((await invokeNative<DockStatus>('browser_preview_status')).canGoBack, false)
  } finally {
    await invokeNative('browser_preview_action', { action: 'close' }).catch(() => undefined)
    server.closeAllConnections()
    server.close()
  }
})
