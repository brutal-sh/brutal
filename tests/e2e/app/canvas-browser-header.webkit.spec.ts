import { expect, test } from '@playwright/test'

import { OPEN_PENCIL_PLUGIN_DATA, pluginDataEntry } from '@open-pencil/scene-graph/plugin-data'

import {
  canvasBrowserFixtureAddress as address,
  openBrowserFixture
} from '#tests/helpers/tauri/browser/canvas-preview'

const siblingAddress = new URL('/view-03.html', address).href

test('keeps canvas browser actions clickable next to the inspector', async ({ page }) => {
  const { actions, finishInitialLoad, setCanvasLocation } = await openBrowserFixture(page)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  const pageColor = await page.evaluate(() => window.openPencil?.getStore?.()?.state.pageColor)
  expect(pageColor).toEqual({ r: 0x18 / 255, g: 0x18 / 255, b: 0x1b / 255, a: 1 })
  await page.evaluate(
    (entry) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      const pageId = store.state.currentPageId
      const nodeId = store.graph.createNode('FRAME', pageId, {
        name: 'Covered browser',
        x: 0,
        y: 0,
        width: 340,
        height: 100,
        fills: [],
        pluginData: [entry]
      }).id
      store.select([nodeId])
      store.requestRender()
    },
    pluginDataEntry(OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl, address)
  )

  const inspector = page.getByTestId('properties-panel')
  await expect(inspector).toBeVisible()
  const panUnderInspector = (exposedWidth: number) =>
    page.evaluate((width) => {
      const store = window.openPencil?.getStore?.()
      const canvas = document.querySelector('[data-test-id="canvas-area"] canvas')
      const inspector = document.querySelector('[data-test-id="properties-panel"]')
      if (!store || !canvas || !inspector) throw new Error('Missing canvas or inspector')
      const bounds = canvas.getBoundingClientRect()
      const panel = inspector.getBoundingClientRect()
      const left = panel.left - bounds.left - width
      const top = panel.top - bounds.top + 52
      store.centerOn(bounds.width / 2 - left, bounds.height / 2 - top, 1)
    }, exposedWidth)
  const more = page.getByRole('button', { name: 'More browser actions', exact: true })
  await panUnderInspector(152)
  await expect(more).toBeVisible()
  const hit = async () =>
    page.getByRole('button', { name: /open browser/i, exact: true }).evaluate((button) => {
      const rect = button.getBoundingClientRect()
      return button.contains(
        document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      )
    })
  await expect.poll(hit, { timeout: 1500 }).toBe(true)
  await page.getByRole('button', { name: /open browser/i, exact: true }).click()
  const pause = page.getByRole('button', { name: 'Pause', exact: true })
  await expect(pause).toBeVisible()
  await expect(more).toBeHidden()
  await panUnderInspector(152)
  await expect(more).toBeVisible()
  await expect
    .poll(() => actions)
    .toContainEqual({
      command: 'canvas_browser_sync',
      args: expect.objectContaining({
        url: address,
        placement: expect.objectContaining({
          clip: expect.objectContaining({ width: expect.any(Number) }),
          viewport: { width: 340, height: 68 }
        })
      })
    })
  const presentation = page.getByRole('dialog', { name: 'Live browser presentation' })
  const title = page.getByText('Covered browser', { exact: true })
  await title.dblclick()
  await expect(presentation).toBeVisible()
  await expect(
    presentation.getByRole('textbox', { name: 'Address for Covered browser' })
  ).toHaveValue(address)
  await expect(presentation.locator('[aria-busy="true"]')).toBeVisible()
  await presentation.getByRole('button', { name: 'Stop presenting' }).click()
  await expect(presentation).toBeHidden()

  finishInitialLoad()
  await more.click()
  await page.getByRole('menuitem', { name: 'Present browser', exact: true }).click()
  await expect(presentation).toBeVisible()
  await presentation.getByRole('button', { name: 'Stop presenting' }).click()
  await expect(presentation).toBeHidden()
  await expect(inspector.getByRole('textbox', { name: 'Browser start URL' })).toHaveValue(address)
  await expect(page.getByTestId('canvas-element')).toBeFocused()
  const sessionsUsed = actions.flatMap(({ command, args }) =>
    command === 'canvas_browser_sync' &&
    args &&
    typeof args === 'object' &&
    'session' in args &&
    typeof args.session === 'string'
      ? [args.session]
      : []
  )
  expect(new Set(sessionsUsed).size).toBe(1)

  await more.click()
  await page.getByRole('menuitem', { name: 'Reload browser', exact: true }).click()
  await expect
    .poll(() => actions)
    .toContainEqual({
      command: 'canvas_browser_action',
      args: expect.objectContaining({ action: 'reload' })
    })

  // A loaded tile can expose both a still attachment and a way to reveal the full browser.
  await panUnderInspector(112)
  const attach = page.getByRole('button', { name: 'Attach browser still to Chat' })
  await expect(attach).toBeVisible()
  expect((await attach.boundingBox())?.width).toBeGreaterThanOrEqual(28)
  await expect
    .poll(() =>
      pause.evaluate((button) => {
        const { right, top, height } = button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(right - 3, top + height / 2))
      })
    )
    .toBe(true)
  await more.click()
  await expect(page.getByRole('menuitem', { name: 'Bring browser into view' })).toBeVisible()
  await page.keyboard.press('Escape')

  // Wider clipped strips still need the menu while the expanded controls cannot fit.
  for (const width of [260, 328]) {
    await panUnderInspector(width)
    await expect(more).toBeVisible()
    await pause.click({ trial: true })
  }
  await more.click()
  await page.getByRole('menuitem', { name: 'Reload browser', exact: true }).click()

  await panUnderInspector(64)
  await expect(more).toBeHidden()
  const reveal = page.getByRole('button', { name: 'Bring browser into view', exact: true })
  await expect(reveal).toBeVisible()
  const clickPageBody = () =>
    page.evaluate((url) => {
      window.dispatchEvent(new CustomEvent('qa-click-canvas-browser', { detail: url }))
    }, address)
  await clickPageBody()
  await expect(page.getByRole('button', { name: 'Reload browser', exact: true })).toBeVisible()

  await pause.click()
  await page.keyboard.press('ControlOrMeta+,')
  await page.getByTestId('settings-section-general').click()
  const autoFrame = page.getByRole('switch', { name: 'Auto-frame canvas browsers' })
  await expect(autoFrame).toBeChecked()
  await autoFrame.click()
  await expect(autoFrame).not.toBeChecked()
  await page.getByTestId('app-settings-done').click()

  await panUnderInspector(152)
  await expect(more).toBeVisible()
  const clippedMenu = await more.boundingBox()
  const open = page.getByRole('button', { name: 'Open browser', exact: true })
  await open.click()
  await expect(pause).toBeVisible()
  await expect(more).toBeVisible()
  expect(await more.boundingBox()).toEqual(clippedMenu)
  await clickPageBody()
  await expect(more).toBeVisible()
  expect(await more.boundingBox()).toEqual(clippedMenu)
  await more.click()
  await page.getByRole('menuitem', { name: 'Bring browser into view', exact: true }).click()
  await expect(more).toBeHidden()
  const startURL = inspector.getByRole('textbox', { name: 'Browser start URL' })
  await expect(startURL).toHaveValue(address)
  await startURL.fill('file:///tmp/unapproved.html')
  await startURL.press('Enter')
  await expect(startURL).toHaveAttribute('aria-invalid', 'true')
  await startURL.press('Escape')
  await expect(startURL).toHaveValue(address)

  const editedAddress = new URL('/second.html', address).href
  await startURL.fill(editedAddress)
  await startURL.press('Enter')
  await expect(startURL).toHaveValue(editedAddress)
  await expect
    .poll(() => actions)
    .toContainEqual({
      command: 'canvas_browser_sync',
      args: expect.objectContaining({ url: editedAddress, placement: expect.any(Object) })
    })
  await page.keyboard.press('ControlOrMeta+z')
  await expect(startURL).toHaveValue(address)

  await pause.click()
  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    const id = store?.state.selectedIds.values().next().value
    if (!store || !id) throw new Error('Missing selected browser')
    store.graph.updateNode(id, { width: 154, height: 102 })
    store.centerOn(77, 51, 0.69)
    store.requestRender()
  })
  await expect(open).toBeVisible()
  await expect(more).toBeVisible()
  await open.click()
  await expect(pause).toBeVisible()
  await more.click()
  await expect(page.getByRole('menuitem', { name: 'Reload browser', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  await test.step('submits searches from a compact browser without changing its saved address', async () => {
    const liveAddress = new URL('/current.html', address).href
    setCanvasLocation(liveAddress)
    await page
      .getByText('Covered browser', { exact: true })
      .filter({ visible: true })
      .first()
      .hover()
    await expect(page.getByRole('tooltip')).toContainText(liveAddress)
    setCanvasLocation(null)
    const field = page.getByRole('textbox', { name: 'Address for Covered browser' })
    const editAddress = async () => {
      await more.click()
      await page.getByRole('menuitem', { name: 'Edit browser address' }).click()
      await expect(field).toBeFocused()
    }
    const lastPlacement = actions.findLast(
      ({ command, args }) =>
        command === 'canvas_browser_sync' &&
        args &&
        typeof args === 'object' &&
        'placement' in args &&
        !!args.placement &&
        'url' in args &&
        args.url === address
    )
    const placementArgs = lastPlacement?.args
    if (
      !placementArgs ||
      typeof placementArgs !== 'object' ||
      !('session' in placementArgs) ||
      typeof placementArgs.session !== 'string'
    ) {
      throw new Error('Missing canvas browser session')
    }
    const { session } = placementArgs
    const navigations = () => actions.filter(({ command }) => command === 'canvas_browser_navigate')

    await editAddress()
    await field.fill('canvas & 布局')
    await field.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 })
    await expect(field).toBeFocused()
    await expect(field).toHaveValue('canvas & 布局')
    expect(navigations()).toHaveLength(0)
    await field.press('Enter')
    await expect.poll(navigations).toEqual([
      {
        command: 'canvas_browser_navigate',
        args: expect.objectContaining({
          session,
          url: 'https://www.google.com/search?q=canvas+%26+%E5%B8%83%E5%B1%80'
        })
      }
    ])
    await expect(field).toBeHidden()

    await page.keyboard.press('ControlOrMeta+,')
    await page.getByTestId('settings-section-general').click()
    await page.getByRole('combobox', { name: 'Search engine' }).click()
    await page.getByRole('option', { name: 'Baidu', exact: true }).click()
    await page.getByTestId('app-settings-done').click()

    await editAddress()
    await field.fill('canvas & 布局')
    await field.press('Enter')
    await expect
      .poll(() => navigations().at(-1))
      .toEqual({
        command: 'canvas_browser_navigate',
        args: expect.objectContaining({
          session,
          url: 'https://www.baidu.com/s?wd=canvas+%26+%E5%B8%83%E5%B1%80'
        })
      })
    await editAddress()
    await field.fill('   ')
    await field.press('Enter')
    await expect(field).toBeHidden()
    expect(navigations()).toHaveLength(2)
    await expect(startURL).toHaveValue(address)
  })

  await test.step('submits the presented browser address once after composition', async () => {
    await title.dblclick()
    await expect(presentation).toBeVisible()
    const field = presentation.getByRole('textbox', { name: 'Address for Covered browser' })
    const before = actions.length
    const navigations = () =>
      actions.slice(before).filter(({ command }) => command === 'canvas_browser_navigate')

    await field.click()
    await field.fill(editedAddress)
    await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    await field.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 })
    await field.dispatchEvent('keydown', { key: 'Enter', repeat: true })
    await expect(field).toBeFocused()
    await expect(field).toHaveValue(editedAddress)
    expect(navigations()).toHaveLength(0)

    await field.press('Enter')
    await expect.poll(navigations).toEqual([
      {
        command: 'canvas_browser_navigate',
        args: expect.objectContaining({ url: editedAddress })
      }
    ])
    await presentation.getByRole('button', { name: 'Stop presenting' }).click()
    await expect(inspector.getByRole('textbox', { name: 'Browser start URL' })).toHaveValue(address)
  })

  await pause.click()
  await expect(open).toBeVisible()
})

test('scrolls to the final compact browser action inside the menu', async ({ page }) => {
  const { actions, finishInitialLoad } = await openBrowserFixture(page)
  finishInitialLoad()
  await page.setViewportSize({ width: 560, height: 400 })
  await page.evaluate(
    (entry) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      store.graph.createNode('FRAME', store.state.currentPageId, {
        name: 'Compact browser',
        x: 0,
        y: 0,
        width: 154,
        height: 102,
        fills: [],
        pluginData: [entry]
      })
      store.centerOn(77, 32, 1)
      store.requestRender()
    },
    pluginDataEntry(OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl, address)
  )

  await page.getByRole('button', { name: 'Open browser', exact: true }).click()
  await page.clock.runFor(400)
  await expect
    .poll(() =>
      actions.some(
        ({ command, args }) =>
          command === 'canvas_browser_sync' &&
          args &&
          typeof args === 'object' &&
          'placement' in args &&
          !!args.placement
      )
    )
    .toBe(true)
  const more = page.getByRole('button', { name: 'More browser actions', exact: true })
  await more.press('Enter')
  const browserMenu = page.getByRole('menu')
  const reload = browserMenu.getByRole('menuitem', { name: 'Reload browser' })
  await expect(reload).toBeVisible()
  await page.keyboard.press('End')
  await expect(reload).toBeFocused()
  await expect
    .poll(() =>
      reload.evaluate((item) => {
        const menu = item.closest('[role="menu"]')
        if (!menu) return false
        const action = item.getBoundingClientRect()
        const bounds = menu.getBoundingClientRect()
        return action.top >= bounds.top && action.bottom <= Math.min(bounds.bottom, innerHeight)
      })
    )
    .toBe(true)
  await page.keyboard.press('Enter')
  await expect
    .poll(() => actions)
    .toContainEqual({
      command: 'canvas_browser_action',
      args: expect.objectContaining({ action: 'reload' })
    })
})

test('keeps the previous canvas still only until sidebar navigation finishes', async ({
  page
}) => {
  const fixture = await openBrowserFixture(page)
  fixture.finishInitialLoad()
  fixture.allowBackdropCapture()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(
    (entry) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      store.graph.createNode('FRAME', store.state.currentPageId, {
        name: 'Sidebar browser',
        x: 0,
        y: 0,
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

  await page.getByRole('button', { name: 'Open browser', exact: true }).press('Enter')
  await page.clock.runFor(450)
  await expect
    .poll(() => fixture.actions.some(({ command }) => command === 'canvas_browser_frame'))
    .toBe(true)
  const openSidebar = page.getByRole('button', { name: 'Open in sidebar' })
  const returnToCanvas = page.getByRole('button', { name: 'Return to canvas' })
  const still = page
    .locator('[data-compact]')
    .filter({
      has: page.getByText('Sidebar browser', { exact: true })
    })
    .locator('..')
    .locator('img[src^="blob:"]')
  await openSidebar.press('Enter')
  await expect(still).toBeVisible()
  const resumeOriginal = fixture.holdCanvasPlacement()
  try {
    await returnToCanvas.press('Enter')
    await expect(still).toBeVisible()
  } finally {
    resumeOriginal()
  }

  await openSidebar.press('Enter')
  await expect(still).toBeVisible()
  await fixture.setNavigationStatus(address, 'loading')
  const resumeNavigated = fixture.holdCanvasPlacement()
  try {
    await returnToCanvas.press('Enter')
    await expect(returnToCanvas).toHaveCount(0)
    await expect(still).toBeVisible()
    await fixture.setNavigationStatus(address, 'ready')
    await expect(still).toHaveCount(0, { timeout: 1500 })
  } finally {
    resumeNavigated()
  }
})

test('keeps sidebar viewport choices with the browser that owns them', async ({ page }) => {
  const { actions, finishInitialLoad } = await openBrowserFixture(page)
  finishInitialLoad()
  await page.setViewportSize({ width: 1440, height: 900 })
  const titles = ['First browser', 'Second browser']
  await page.evaluate(
    (browsers) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      for (const [index, { name, entry }] of browsers.entries()) {
        store.graph.createNode('FRAME', store.state.currentPageId, {
          name,
          x: 410 * index,
          y: 0,
          width: 380,
          height: 180,
          fills: [],
          pluginData: [entry]
        })
      }
      store.clearSelection()
      store.centerOn(395, 90, 1)
      store.requestRender()
    },
    titles.map((name, index) => ({
      name,
      entry: pluginDataEntry(
        OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl,
        index === 0 ? address : siblingAddress
      )
    }))
  )
  const dock = async (name: string, compact = false) => {
    const header = page
      .locator('[data-compact]')
      .filter({ has: page.getByText(name, { exact: true }) })
    if (compact) {
      await header.getByRole('button', { name: 'More browser actions' }).press('Enter')
      await page.getByRole('menuitem', { name: 'Open in sidebar', exact: true }).press('Enter')
    } else await header.getByRole('button', { name: 'Open in sidebar' }).press('Enter')
  }
  const desktop = page.getByRole('button', { name: 'Viewport: Desktop. Switch to Phone' })
  const phone = page.getByRole('button', { name: 'Viewport: Phone. Switch to Tablet' })
  const returnToCanvas = page.getByRole('button', { name: 'Return to canvas' })

  const moreOptions = page.getByRole('button', { name: 'More options', exact: true })
  const expectZoom = async (value: string) => {
    await moreOptions.press('Enter')
    await expect(page.getByRole('menuitem', { name: `Zoom: ${value}` })).toBeVisible()
    await page.keyboard.press('Escape')
  }

  const firstHeader = page.locator('[data-compact]').filter({
    has: page.getByText('First browser', { exact: true })
  })
  await firstHeader.getByRole('button', { name: 'Open browser', exact: true }).press('Enter')
  const picker = firstHeader.getByRole('button', { name: 'Drag an element to the canvas' })
  await picker.press('Enter')
  await expect(picker).toHaveAttribute('aria-pressed', 'true')
  const pickerStarts = () =>
    actions.filter(
      ({ command, args }) =>
        command === 'canvas_browser_drag' &&
        !!args &&
        typeof args === 'object' &&
        'action' in args &&
        args.action === 'start'
    )
  await expect.poll(pickerStarts).toHaveLength(1)
  const start = pickerStarts()[0]?.args
  if (!start || typeof start !== 'object' || !('session' in start) || !('token' in start))
    throw new Error('Missing live canvas picker identity')
  await dock('First browser')
  await expect
    .poll(() => actions)
    .toContainEqual({
      command: 'canvas_browser_drag',
      args: expect.objectContaining({ action: 'stop', session: start.session, token: start.token })
    })
  await moreOptions.press('Enter')
  await page.getByRole('menuitem', { name: 'Reset Zoom to 100%' }).press('Enter')
  await desktop.press('Enter')
  await expect(phone).toBeVisible()
  const beforeReturn = actions.length
  await returnToCanvas.press('Enter')
  await expect(page.getByTestId('canvas-element')).toBeFocused()
  await expect(picker).toHaveAttribute('aria-pressed', 'false')
  await expect
    .poll(() => actions.slice(beforeReturn))
    .toContainEqual({
      command: 'canvas_browser_sync',
      args: expect.objectContaining({
        session: start.session,
        url: address,
        placement: expect.any(Object)
      })
    })
  await expect
    .poll(() =>
      page.evaluate(() => {
        const store = window.openPencil?.getStore?.()
        return [...(store?.state.selectedIds ?? [])].map((id) => store?.graph.getNode(id)?.name)
      })
    )
    .toEqual(['First browser'])

  await dock('Second browser', true)
  await expect(desktop).toBeVisible()
  await expectZoom('50%')
  await returnToCanvas.press('Enter')

  await dock('First browser')
  await phone.press('Enter')
  await page.getByRole('button', { name: 'Viewport: Tablet. Switch to Desktop' }).press('Enter')
  await expectZoom('100%')
  await returnToCanvas.press('Enter')
  await page.getByRole('button', { name: 'Browser preview', exact: true }).press('Enter')
  await expect(desktop).toBeVisible()
  await expectZoom('50%')
})

test('can retry local HTML directly after wrong document confirmation', async ({ page }) => {
  const confirmationError = 'Choose the document already open in Brutal.'
  let attempts = 0
  const { actions, finishInitialLoad } = await openBrowserFixture(page, () => {
    if (++attempts === 1) throw new Error(confirmationError)
    return true
  })
  finishInitialLoad()
  const relativeAddress = './site/local.html'
  await page.evaluate(
    (entry) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      store.setDocumentSource('Design.pen', 'pen', undefined, '/owned/Design.pen')
      store.graph.createNode('FRAME', store.state.currentPageId, {
        name: 'Local HTML',
        width: 340,
        height: 150,
        fills: [],
        pluginData: [entry]
      })
      store.requestRender()
    },
    pluginDataEntry(OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl, relativeAddress)
  )

  const open = page.getByRole('button', { name: 'Open browser', exact: true })
  await open.click()
  await expect(page.getByRole('status').filter({ hasText: confirmationError })).toBeVisible()
  await expect(open).toBeVisible()
  const placements = () =>
    actions.filter(
      ({ command, args }) =>
        command === 'canvas_browser_sync' &&
        !!args &&
        typeof args === 'object' &&
        'placement' in args &&
        !!args.placement
    )
  expect(placements()).toHaveLength(0)

  await open.click()
  await expect(page.getByRole('status').filter({ hasText: confirmationError })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await expect.poll(placements).toContainEqual({
    command: 'canvas_browser_sync',
    args: expect.objectContaining({ url: relativeAddress, documentRequestId: expect.any(String) })
  })
  expect(attempts).toBe(2)
})
