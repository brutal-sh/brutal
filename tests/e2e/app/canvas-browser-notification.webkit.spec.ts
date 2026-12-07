import { expect, test } from '@playwright/test'

import { OPEN_PENCIL_PLUGIN_DATA, pluginDataEntry } from '@open-pencil/scene-graph/plugin-data'

import type * as ShellUI from '@/app/shell/ui'

import {
  canvasBrowserFixtureAddress as address,
  openBrowserFixture
} from '#tests/helpers/tauri/browser/canvas-preview'

const siblingAddress = new URL('/view-03.html', address).href

test('clips only the live canvas browser under a notification and restores its full session', async ({
  page
}) => {
  const { actions, finishInitialLoad } = await openBrowserFixture(page)
  finishInitialLoad()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(
    (entries) => {
      const store = window.openPencil?.getStore?.()
      const canvas = document.querySelector('[data-test-id="canvas-area"] canvas')
      if (!store || !canvas) throw new Error('Missing canvas')
      const box = canvas.getBoundingClientRect()
      for (const [index, entry] of entries.entries()) {
        store.graph.createNode('FRAME', store.state.currentPageId, {
          name: index === 0 ? 'Covered test browser' : 'Neighbor test browser',
          x: (index === 0 ? 570 : 995) - box.left,
          y: (index === 0 ? 115 : 370) - box.top,
          width: 240,
          height: 220,
          pluginData: [entry]
        })
      }
      store.setViewportSize(box.width, box.height)
      store.centerOn(box.width / 2, box.height / 2, 1)
      store.requestRender()
    },
    [address, siblingAddress].map((url) =>
      pluginDataEntry(OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl, url)
    )
  )
  const open = page.getByRole('button', { name: 'Open browser', exact: true })
  await open.first().click()
  await open.click()
  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    const canvas = document.querySelector('[data-test-id="canvas-area"] canvas')
    if (!store || !canvas) throw new Error('Missing canvas')
    const first = store.graph.getChildren(store.state.currentPageId)[0]
    if (!first) throw new Error('Missing browser')
    const box = canvas.getBoundingClientRect()
    store.setViewportSize(box.width, box.height)
    store.centerOn(
      first.x + box.width / 2 - 570 + box.left,
      first.y + box.height / 2 - 115 + box.top,
      1
    )
  })
  const placements = (url: string) =>
    actions
      .filter(
        ({ command, args }) =>
          command === 'canvas_browser_sync' &&
          !!args &&
          typeof args === 'object' &&
          'url' in args &&
          args.url === url &&
          'placement' in args
      )
      .map(({ args }) => args)
  await expect
    .poll(() => placements(address).at(-1))
    .toMatchObject({
      placement: expect.objectContaining({ bounds: expect.objectContaining({ y: 148 }) })
    })
  await expect
    .poll(() => placements(siblingAddress).at(-1))
    .toMatchObject({
      placement: expect.objectContaining({ bounds: expect.any(Object) })
    })
  const initial = placements(address).at(-1)
  const siblingCount = placements(siblingAddress).length
  await page.evaluate(async (path) => {
    const { toast } = (await import(path)) as typeof ShellUI
    toast.error('An export warning can overlap part of the browser page. '.repeat(16))
  }, '/src/app/shell/ui.ts')
  const notice = page.locator('[data-slot="toast"]')
  await expect(notice).toBeVisible()
  await expect
    .poll(() => placements(address).at(-1))
    .toMatchObject({
      placement: expect.objectContaining({ clip: expect.any(Object) })
    })
  expect(placements(siblingAddress)).toHaveLength(siblingCount)
  await notice.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(notice).toBeHidden()
  await expect.poll(() => placements(address).at(-1)).toEqual(initial)
  expect(placements(siblingAddress)).toHaveLength(siblingCount)

  await page.getByText('Covered test browser', { exact: true }).dblclick()
  const presentation = page.getByRole('dialog', { name: 'Live browser presentation' })
  await expect(presentation).toBeVisible()
  await page.evaluate(async (path) => {
    const { toast } = (await import(path)) as typeof ShellUI
    toast.error('The presentation is still open after an export warning. '.repeat(24))
  }, '/src/app/shell/ui.ts')
  await expect(notice).toBeVisible()
  await notice.getByRole('button', { name: 'Close', exact: true }).click({ timeout: 2500 })
  await expect(notice).toBeHidden()
  await expect(presentation).toBeVisible()
  await presentation.getByRole('button', { name: 'Stop presenting' }).click()
  await expect(presentation).toBeHidden()
})
