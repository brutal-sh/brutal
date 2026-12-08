import { expect, test } from '@playwright/test'

import { OPEN_PENCIL_PLUGIN_DATA, pluginDataEntry } from '@open-pencil/scene-graph/plugin-data'

import {
  canvasBrowserFixtureAddress as address,
  openBrowserFixture
} from '#tests/helpers/tauri/browser/canvas-preview'

const siblingAddress = new URL('/view-03.html', address).href

test('keeps canvas browser wake available when the parked capture is rejected', async ({
  page
}) => {
  const { actions, allowParkedFallbackCapture, finishInitialLoad, holdCanvasPlacement } =
    await openBrowserFixture(page)
  finishInitialLoad()
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.evaluate(
    (browsers) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      for (const [index, browser] of browsers.entries()) {
        store.graph.createNode('FRAME', store.state.currentPageId, {
          name: browser.name,
          x: index * 260,
          y: 0,
          width: 220,
          height: 180,
          fills: [],
          pluginData: [browser.entry]
        })
      }
      store.centerOn(240, 90, 1)
      store.requestRender()
    },
    [
      {
        name: 'Source browser',
        entry: pluginDataEntry(OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl, address)
      },
      {
        name: 'Sibling browser',
        entry: pluginDataEntry(OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl, siblingAddress)
      }
    ]
  )

  const open = page.getByRole('button', { name: 'Open browser', exact: true })
  await expect(open).toHaveCount(2)
  await open.first().click()
  await open.click()
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toHaveCount(2)
  await expect
    .poll(
      () =>
        actions.filter(
          ({ command, args }) =>
            command === 'canvas_browser_sync' &&
            args &&
            typeof args === 'object' &&
            'placement' in args &&
            !!args.placement &&
            'url' in args &&
            args.url === siblingAddress
        ).length
    )
    .toBeGreaterThan(0)

  const resume = page.getByRole('button', { name: 'Resume Source browser' })
  const focusBrowserPair = () =>
    page.evaluate(
      ([first, second]) => {
        window.dispatchEvent(new CustomEvent('qa-focus-canvas-browser', { detail: first }))
        window.dispatchEvent(new CustomEvent('qa-focus-canvas-browser', { detail: second }))
      },
      [address, siblingAddress]
    )

  await focusBrowserPair()
  await page.clock.fastForward(5_100)
  await expect(resume.getByText('Resume browser', { exact: true })).toBeVisible()
  const lastParkedCapture = () =>
    actions.findLast(
      ({ command, args }) =>
        command === 'canvas_browser_frame' &&
        args &&
        typeof args === 'object' &&
        'frame' in args &&
        args.frame === 'parked-fallback'
    )
  await expect.poll(lastParkedCapture).toBeDefined()
  const parkedArgs = lastParkedCapture()?.args
  if (!parkedArgs || typeof parkedArgs !== 'object' || !('session' in parkedArgs))
    throw new Error('Missing canvas browser session')
  const { session } = parkedArgs

  const focusCommand = {
    command: 'canvas_browser_action',
    args: expect.objectContaining({ session, action: 'focus' })
  }
  const wakeStart = actions.length
  await resume.focus()
  await resume.press('Enter')
  await expect(resume).toHaveCount(0)
  await expect.poll(() => actions.slice(wakeStart)).toContainEqual(focusCommand)
  await page.clock.runFor(450)
  await expect
    .poll(() => actions.slice(wakeStart))
    .toContainEqual({
      command: 'canvas_browser_frame',
      args: expect.objectContaining({ session, frame: 'backdrop' })
    })

  allowParkedFallbackCapture()
  await focusBrowserPair()
  const parkStart = actions.length
  await page.clock.fastForward(5_100)
  await expect
    .poll(() => actions.slice(parkStart))
    .toContainEqual({
      command: 'canvas_browser_frame',
      args: expect.objectContaining({ session, frame: 'parked-fallback' })
    })
  await expect(resume).toBeVisible()
  await page.mouse.move(0, 0)
  await expect(resume.getByText('Resume browser', { exact: true })).toHaveCSS('opacity', '0')
  const still = resume.locator('..').locator('img[src^="blob:"]')
  await expect(still).toBeVisible()
  await expect
    .poll(() => still.evaluate((img) => img instanceof HTMLImageElement && img.naturalWidth))
    .toBe(1)
  const savedStill = await still.getAttribute('src')
  if (!savedStill) throw new Error('Missing captured preview')

  const finalWakeStart = actions.length
  const releasePlacement = holdCanvasPlacement()
  const canvas = page.getByTestId('canvas-element')
  try {
    await resume.click()
    await expect
      .poll(() => actions.slice(finalWakeStart))
      .toContainEqual({
        command: 'canvas_browser_sync',
        args: expect.objectContaining({ session, url: address, placement: expect.any(Object) })
      })
    await canvas.focus()
    await expect(canvas).toBeFocused()
  } finally {
    releasePlacement()
  }
  await expect
    .poll(() => actions.slice(finalWakeStart))
    .toContainEqual({
      command: 'canvas_browser_frame',
      args: expect.objectContaining({ session, frame: 'backdrop' })
    })
  expect(actions.slice(finalWakeStart)).not.toContainEqual(focusCommand)
  await expect(canvas).toBeFocused()

  await focusBrowserPair()
  const rejectedRefreshStart = actions.length
  await page.clock.fastForward(5_100)
  await expect(resume).toBeVisible()
  await expect
    .poll(() => actions.slice(rejectedRefreshStart))
    .toContainEqual({
      command: 'canvas_browser_frame',
      args: expect.objectContaining({ session, frame: 'parked' })
    })
  await expect(still).toHaveAttribute('src', savedStill)
  await expect(still).toBeVisible()
  const header = page.locator('[data-compact]').filter({
    has: page.getByText('Source browser', { exact: true })
  })
  await header.getByRole('button', { name: 'More browser actions' }).press('Enter')
  await page.getByRole('menuitem', { name: 'Open in sidebar' }).press('Enter')
  const returnToCanvas = page.getByRole('button', { name: 'Return to canvas' })
  await expect(returnToCanvas).toBeVisible()
  const returnStart = actions.length
  await returnToCanvas.press('Enter')
  await expect(canvas).toBeFocused()
  await expect(resume).toHaveCount(0, { timeout: 1_500 })
  await expect
    .poll(() => actions.slice(returnStart))
    .toContainEqual({
      command: 'canvas_browser_sync',
      args: expect.objectContaining({ session, url: address, placement: expect.any(Object) })
    })
  expect(actions.slice(returnStart)).not.toContainEqual(focusCommand)
})
