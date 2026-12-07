import { expect, test } from '@playwright/test'

import { OPEN_PENCIL_PLUGIN_DATA, pluginDataEntry } from '@open-pencil/scene-graph/plugin-data'

import {
  canvasBrowserFixtureAddress as address,
  openBrowserFixture
} from '#tests/helpers/tauri/browser/canvas-preview'

test('cancels the live element picker when the editor becomes read-only', async ({ page }) => {
  const { actions, finishInitialLoad } = await openBrowserFixture(page)
  finishInitialLoad()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(
    (entry) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      store.graph.createNode('FRAME', store.state.currentPageId, {
        name: 'Picker browser',
        width: 380,
        height: 180,
        fills: [],
        pluginData: [entry]
      })
      store.clearSelection()
      store.centerOn(190, 90, 1)
      store.requestRender()
    },
    pluginDataEntry(OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl, address)
  )

  const setReadOnly = (value: boolean) =>
    page.evaluate((readOnly) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      store.setReadOnly(readOnly)
    }, value)

  await page.getByRole('button', { name: 'Open browser', exact: true }).press('Enter')
  const picker = page.getByRole('button', { name: 'Drag an element to the canvas' })
  await picker.press('Enter')
  await expect(picker).toHaveAttribute('aria-pressed', 'true')
  const start = () =>
    actions.find(
      ({ command, args }) =>
        command === 'canvas_browser_drag' &&
        !!args &&
        typeof args === 'object' &&
        'action' in args &&
        args.action === 'start'
    )?.args
  await expect.poll(start).toBeDefined()
  const started = start()
  if (!started || typeof started !== 'object' || !('session' in started) || !('token' in started))
    throw new Error('Missing live canvas picker identity')

  await setReadOnly(true)
  await expect(picker).toBeDisabled()
  await expect(picker).toHaveAttribute('aria-pressed', 'false')
  await expect
    .poll(() => actions)
    .toContainEqual({
      command: 'canvas_browser_drag',
      args: expect.objectContaining({
        action: 'stop',
        session: started.session,
        token: started.token
      })
    })
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()

  await setReadOnly(false)
  await expect(picker).toBeEnabled()
  await expect(picker).toHaveAttribute('aria-pressed', 'false')
  await picker.press('Enter')
  await expect(picker).toHaveAttribute('aria-pressed', 'true')
  await expect
    .poll(() => actions)
    .toContainEqual({
      command: 'canvas_browser_drag',
      args: expect.objectContaining({
        action: 'start',
        session: started.session,
        token: expect.not.stringMatching(String(started.token))
      })
    })
})
