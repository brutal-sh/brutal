import { expect, test, type Page } from '@playwright/test'

import { OPEN_PENCIL_PLUGIN_DATA, pluginDataEntry } from '@open-pencil/scene-graph/plugin-data'

import {
  canvasBrowserFixtureAddress as address,
  openBrowserFixture
} from '#tests/helpers/tauri/browser/canvas-preview'

async function openPickerBrowser(page: Page, width: number) {
  const fixture = await openBrowserFixture(page)
  fixture.finishInitialLoad()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(
    ({ entry, width }) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      store.graph.createNode('FRAME', store.state.currentPageId, {
        name: 'Picker browser',
        width,
        height: 180,
        fills: [],
        pluginData: [entry]
      })
      store.clearSelection()
      store.centerOn(width / 2, 90, 1)
      store.requestRender()
    },
    { entry: pluginDataEntry(OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl, address), width }
  )

  const setReadOnly = (value: boolean) =>
    page.evaluate((readOnly) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      store.setReadOnly(readOnly)
    }, value)

  await page.getByRole('button', { name: 'Open browser', exact: true }).press('Enter')
  return { ...fixture, setReadOnly }
}

test('cancels the live element picker when the editor becomes read-only', async ({ page }) => {
  const { actions, setReadOnly } = await openPickerBrowser(page, 380)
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

test('requires a new compact picker gesture after edit access returns during placement', async ({
  page
}) => {
  const { actions, setReadOnly, holdCanvasPlacement } = await openPickerBrowser(page, 260)
  const more = page.getByRole('button', { name: 'More browser actions' })
  const pick = page.getByRole('menuitemcheckbox', { name: 'Drag an element to the canvas' })
  const sync = {
    command: 'canvas_browser_sync',
    args: expect.objectContaining({ placement: expect.any(Object) })
  }
  await expect.poll(() => actions).toContainEqual(sync)
  await more.press('Enter')
  await expect(pick).toBeEnabled()
  await expect
    .poll(() => actions)
    .toContainEqual({
      command: 'canvas_browser_sync',
      args: expect.objectContaining({ placement: null })
    })
  const release = holdCanvasPlacement()
  const afterMenu = actions.length
  try {
    await pick.press('Enter')
    await expect.poll(() => actions.slice(afterMenu)).toContainEqual(sync)
    await setReadOnly(true)
    await setReadOnly(false)
  } finally {
    release()
  }
  await expect
    .poll(() => actions.slice(afterMenu))
    .toContainEqual({
      command: 'canvas_browser_frame',
      args: expect.objectContaining({ frame: 'backdrop' })
    })
  const start = {
    command: 'canvas_browser_drag',
    args: expect.objectContaining({ action: 'start' })
  }
  expect(actions.slice(afterMenu)).not.toContainEqual(start)
  await more.press('Enter')
  await pick.press('Enter')
  await expect.poll(() => actions.slice(afterMenu)).toContainEqual(start)
})
