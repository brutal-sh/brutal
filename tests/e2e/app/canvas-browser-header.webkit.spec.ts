import { expect, test, type Page } from '@playwright/test'

import { OPEN_PENCIL_PLUGIN_DATA, pluginDataEntry } from '@open-pencil/scene-graph/plugin-data'

import { mockOfficialCloudDiscovery } from '#tests/helpers/cloud/discovery'

const address = 'http://127.0.0.1:62832/2/view-02.html'
const siblingAddress = new URL('/view-03.html', address).href

async function openBrowserFixture(page: Page, confirmLocalHTML?: () => boolean) {
  await page.setViewportSize({ width: 1024, height: 640 })
  await page.clock.install()
  await mockOfficialCloudDiscovery(page)
  const actions: { command: string; args: unknown }[] = []
  let holdInitialLoad = true
  await page.exposeBinding('ownedNativeBrowserCall', (_, command: string, args: unknown) => {
    actions.push({ command, args })
    if (command === 'take_pending_open') return { queued: [], interrupted: [] }
    if (['list_system_fonts', 'take_pending_rooms', 'take_pending_cloud_links'].includes(command))
      return []
    if (command === 'credential_status') return 'missing'
    if (command === 'plugin:event|listen') return 1
    if (command === 'canvas_browser_frame') throw new Error('Capture unavailable')
    if (command === 'browser_preview_choose_document_html') return confirmLocalHTML?.()
    if (command === 'canvas_browser_sync') return !holdInitialLoad
    return null
  })
  await page.addInitScript(() => {
    let nextCallback = 1
    type BrowserEvent = { payload: 'loading' | 'ready' | { kind: 'focused' } }
    const callbacks = new Map<number, (event: BrowserEvent) => void>()
    const eventCallbacks = new Map<string, number>()
    const sessions = new Map<string, string>()
    window.addEventListener('qa-focus-canvas-browser', (event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== 'string') return
      const session = sessions.get(event.detail)
      const id = session && eventCallbacks.get(`canvas-browser-input:${session}`)
      if (typeof id === 'number') callbacks.get(id)?.({ payload: { kind: 'focused' } })
    })
    const record = Reflect.get(window, 'ownedNativeBrowserCall') as (
      command: string,
      args: unknown
    ) => Promise<unknown>
    Object.defineProperty(window, '__TAURI_INTERNALS__', {
      value: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        convertFileSrc: (filePath: string) => filePath,
        async invoke(
          command: string,
          args?: {
            event?: string
            handler?: number
            session?: string
            placement?: unknown
            url?: string
          }
        ) {
          const result = await record(command, args)
          if (command === 'plugin:event|listen' && args?.event && args.handler !== undefined) {
            eventCallbacks.set(args.event, args.handler)
          }
          if (command === 'canvas_browser_sync' && args?.session && args.placement) {
            if (args.url) sessions.set(args.url, args.session)
            const id = eventCallbacks.get(`canvas-browser-status:${args.session}`)
            if (id !== undefined) callbacks.get(id)?.({ payload: result ? 'ready' : 'loading' })
          }
          return result
        },
        transformCallback(callback: (event: BrowserEvent) => void) {
          const id = nextCallback++
          callbacks.set(id, callback)
          return id
        },
        unregisterCallback: (id: number) => callbacks.delete(id),
        runCallback: () => null
      }
    })
    Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
      value: { unregisterListener: () => null }
    })
    Object.defineProperty(window, '__TAURI_OS_PLUGIN_INTERNALS__', {
      value: { platform: 'macos' }
    })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'New design', exact: true }).first().click()
  await expect(
    page.getByTestId('canvas-element').and(page.locator('[data-ready="1"]'))
  ).toBeVisible()
  await expect(page.locator('#loader')).toHaveCount(0)
  return {
    actions,
    finishInitialLoad() {
      holdInitialLoad = false
    }
  }
}

test('keeps canvas browser actions clickable next to the inspector', async ({ page }) => {
  const { actions, finishInitialLoad } = await openBrowserFixture(page)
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
  await reveal.click()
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

  await pause.click()
  await expect(open).toBeVisible()

  await test.step('offers a visible resume action when a parked view has no captured frame', async () => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.evaluate(
      (entry) => {
        const store = window.openPencil?.getStore?.()
        const id = store?.state.selectedIds.values().next().value
        if (!store || !id) throw new Error('Missing selected browser')
        store.graph.updateNode(id, { width: 220, height: 180 })
        store.graph.createNode('FRAME', store.state.currentPageId, {
          name: 'Sibling browser',
          x: 260,
          y: 0,
          width: 220,
          height: 180,
          fills: [],
          pluginData: [entry]
        })
        store.clearSelection()
        store.centerOn(240, 90, 1)
        store.requestRender()
      },
      pluginDataEntry(OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl, siblingAddress)
    )
    await expect(open).toHaveCount(2)
    await open.first().click()
    await open.click()
    await expect(pause).toHaveCount(2)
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
    await page.evaluate(
      ([first, second]) => {
        window.dispatchEvent(new CustomEvent('qa-focus-canvas-browser', { detail: first }))
        window.dispatchEvent(new CustomEvent('qa-focus-canvas-browser', { detail: second }))
      },
      [address, siblingAddress]
    )
    await page.clock.fastForward(5_100)
    const resume = page.getByRole('button', { name: 'Resume Covered browser' })
    await expect(resume.getByText('Resume browser', { exact: true })).toBeVisible()
    await expect
      .poll(() => actions)
      .toContainEqual({
        command: 'canvas_browser_frame',
        args: expect.objectContaining({ parked: true })
      })
    await resume.focus()
    await resume.press('Enter')
    await expect(resume).toHaveCount(0)
    await expect
      .poll(() => actions)
      .toContainEqual({
        command: 'canvas_browser_action',
        args: expect.objectContaining({ action: 'focus' })
      })
  })
})

test('keeps sidebar viewport choices with the browser that owns them', async ({ page }) => {
  const { finishInitialLoad } = await openBrowserFixture(page)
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
  const dock = async (name: string) => {
    const header = page
      .locator('[data-compact]')
      .filter({ has: page.getByText(name, { exact: true }) })
    await header.getByRole('button', { name: 'Open in sidebar' }).press('Enter')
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

  await dock('First browser')
  await moreOptions.press('Enter')
  await page.getByRole('menuitem', { name: 'Reset Zoom to 100%' }).press('Enter')
  await desktop.press('Enter')
  await expect(phone).toBeVisible()
  await returnToCanvas.press('Enter')

  await dock('Second browser')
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
