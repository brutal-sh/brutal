import { expect, type Page } from '@playwright/test'

import { createDeferred } from '@/app/runtime/deferred'

import { extractedFixture } from '#tests/helpers/browser-preview/extracted-page'
import { mockOfficialCloudDiscovery } from '#tests/helpers/cloud/discovery'

export const canvasBrowserFixtureAddress = 'http://127.0.0.1:62832/2/view-02.html'

export async function openBrowserFixture(
  page: Page,
  confirmLocalHTML?: () => boolean,
  startAtHome = false
) {
  await page.setViewportSize({ width: 1024, height: 640 })
  await page.clock.install()
  await mockOfficialCloudDiscovery(page)
  const actions: { command: string; args: unknown }[] = []
  const credentials = new Map<string, string>()
  let holdInitialLoad = true
  let allowCanvasBackdrop = false
  let allowParkedFallback = false
  let dockURL: string | null = null
  let canvasLocation: string | null = null
  let dockFailedURL: string | undefined
  let dockLayoutWarning: string | undefined
  let pendingCanvasPlacement: Promise<void> | undefined
  function dockCall(command: string, args: unknown) {
    if (command === 'take_browser_preview_visits')
      throw new Error('Fixture history connection failed')
    if (args && typeof args === 'object') {
      if (command === 'browser_preview_action' && 'action' in args) {
        if (args.action === 'reload' && dockFailedURL) dockURL = dockFailedURL
        if (args.action === 'back' || args.action === 'reload') dockFailedURL = undefined
      }
      if (command === 'browser_preview_open' && 'url' in args && typeof args.url === 'string')
        dockURL = args.url
      if (
        command === 'browser_preview_action' &&
        'action' in args &&
        (args.action === 'close' || args.action === 'suspend')
      )
        dockURL = null
    }
    if (dockURL && ['browser_preview_open', 'browser_preview_status'].includes(command))
      return {
        url: dockURL,
        title: 'Local dock fixture',
        width: 360,
        height: 330,
        captureAvailable: true,
        navigationFailed: dockFailedURL !== undefined,
        failedUrl: dockFailedURL
      }
    return null
  }
  function canvasFrame(args: unknown): true {
    if (args && typeof args === 'object' && 'frame' in args) {
      if (allowCanvasBackdrop && args.frame === 'backdrop') return true
      if (allowParkedFallback && args.frame === 'parked-fallback') return true
    }
    throw new Error('Capture unavailable')
  }
  async function completeCanvasPlacement() {
    await pendingCanvasPlacement
    return !holdInitialLoad
  }
  function dockLayout(args: unknown) {
    if (args && typeof args === 'object' && 'bounds' in args && args.bounds)
      return dockLayoutWarning ?? null
    return null
  }
  const browserCalls = new Map<string, (args: unknown) => unknown>([
    ['browser_preview_layout', dockLayout],
    ['canvas_browser_frame', canvasFrame],
    ['canvas_browser_sync', completeCanvasPlacement],
    ['canvas_browser_location', () => canvasLocation]
  ])
  function credentialCall(command: string, args: unknown) {
    if (command === 'credential_store_availability') return 'available'
    if (!args || typeof args !== 'object' || !('reference' in args))
      return command === 'credential_status' ? 'missing' : null

    const key = JSON.stringify(args.reference)
    if (command === 'credential_status') return credentials.has(key) ? 'configured' : 'missing'
    if (command === 'credential_read') return credentials.get(key) ?? null
    if (command === 'credential_write' && 'value' in args && typeof args.value === 'string')
      credentials.set(key, args.value)
    if (command === 'credential_remove') credentials.delete(key)
    return null
  }
  await page.exposeBinding('ownedNativeBrowserCall', (_, command: string, args: unknown) => {
    actions.push({ command, args })
    if (command === 'take_pending_open') return { queued: [], interrupted: [] }
    if (['list_system_fonts', 'take_pending_rooms', 'take_pending_cloud_links'].includes(command))
      return []
    if (command.startsWith('credential_')) return credentialCall(command, args)
    if (command === 'plugin:event|listen') return 1
    if (command === 'browser_preview_choose_document_html') return confirmLocalHTML?.()
    const browserCall = browserCalls.get(command)
    if (browserCall) return browserCall(args)
    if (
      command === 'browser_preview_extract' &&
      args &&
      typeof args === 'object' &&
      'requestId' in args &&
      'url' in args
    )
      return {
        ...extractedFixture(),
        requestId: args.requestId,
        url: args.url,
        diagnostics: [
          { path: 'body/p[0]', message: 'Generated ::after content is not supported yet.' }
        ]
      }
    if (
      command === 'canvas_browser_drag' &&
      args &&
      typeof args === 'object' &&
      'requestId' in args
    ) {
      return {
        requestId: args.requestId,
        url: canvasBrowserFixtureAddress,
        picking: !('action' in args && args.action === 'stop'),
        pick: null,
        action: null
      }
    }
    return startAtHome ? dockCall(command, args) : null
  })
  await page.addInitScript(() => {
    let nextCallback = 1
    type BrowserEvent = { payload: 'loading' | 'ready' | { kind: 'focused' | 'clicked' } }
    const callbacks = new Map<number, (event: BrowserEvent) => void>()
    const eventCallbacks = new Map<string, number>()
    const sessions = new Map<string, string>()
    window.addEventListener('qa-focus-canvas-browser', (event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== 'string') return
      const session = sessions.get(event.detail)
      const id = session && eventCallbacks.get(`canvas-browser-input:${session}`)
      if (typeof id === 'number') callbacks.get(id)?.({ payload: { kind: 'focused' } })
    })
    window.addEventListener('qa-click-canvas-browser', (event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== 'string') return
      const session = sessions.get(event.detail)
      const id = session && eventCallbacks.get(`canvas-browser-input:${session}`)
      if (typeof id === 'number') callbacks.get(id)?.({ payload: { kind: 'clicked' } })
    })
    window.addEventListener('qa-canvas-browser-navigation', (event) => {
      if (!(event instanceof CustomEvent)) return
      const { address, status } = event.detail as { address: string; status: 'loading' | 'ready' }
      const session = sessions.get(address)
      const id = session && eventCallbacks.get(`canvas-browser-status:${session}`)
      if (typeof id === 'number') callbacks.get(id)?.({ payload: status })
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
          if (command === 'browser_preview_backdrop' || command === 'canvas_browser_frame') {
            const png =
              'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEAQH/69cbGAAAAABJRU5ErkJggg=='
            return (await fetch(png)).arrayBuffer()
          }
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
  if (!startAtHome) {
    await page.getByRole('button', { name: 'New design', exact: true }).first().click()
    await expect(
      page.getByTestId('canvas-element').and(page.locator('[data-ready="1"]'))
    ).toBeVisible()
    await expect(page.locator('#loader')).toHaveCount(0)
  }
  return {
    actions,
    setCanvasLocation(url: string | null) {
      canvasLocation = url
    },
    holdCanvasPlacement() {
      const { promise, resolve } = createDeferred<undefined>()
      pendingCanvasPlacement = promise
      return () => {
        pendingCanvasPlacement = undefined
        resolve(undefined)
      }
    },
    setNavigationStatus(address: string, status: 'loading' | 'ready') {
      return page.evaluate(
        (detail) =>
          window.dispatchEvent(new CustomEvent('qa-canvas-browser-navigation', { detail })),
        { address, status }
      )
    },
    allowBackdropCapture() {
      allowCanvasBackdrop = true
    },
    allowParkedFallbackCapture() {
      allowParkedFallback = true
    },
    deferDockLayouts(warning: string) {
      dockLayoutWarning = warning
      return () => {
        dockLayoutWarning = undefined
      }
    },
    failDockNavigation(url: string) {
      dockFailedURL = url
    },
    finishInitialLoad() {
      holdInitialLoad = false
    }
  }
}
