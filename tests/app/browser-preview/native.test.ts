import { expect, test } from 'bun:test'

import type { invoke } from '@tauri-apps/api/core'

import { createBrowserPreviewController } from '@/app/browser-preview/controller'
import { createBrowserPreviewNative } from '@/app/browser-preview/native'
import { createBrowserPickerController } from '@/app/browser-preview/picker/controller'
import { PREVIEW_PRESETS } from '@/app/browser-preview/schema'
import { createDeferred } from '@/app/runtime/deferred'

import { extractedFixture } from '#tests/helpers/browser-preview/extracted-page'
import { testPath } from '#tests/helpers/paths'

async function assertDocumentHTMLConsent(address: string) {
  const chooser = createDeferred<boolean>()
  const commands: Array<{ command: string; args: Parameters<typeof invoke>[1] }> = []
  const chooserRequests: string[] = []
  let document: string | null = '/owned/Relative HTML QA.pen'
  let selected = chooser.promise
  const status = {
    url: address,
    title: 'Local HTML',
    width: 390,
    height: 600,
    captureAvailable: false,
    documentRelative: true,
    loading: false
  }
  const callNative: typeof invoke = async <T>(
    command: string,
    args?: Parameters<typeof invoke>[1]
  ): Promise<T> => {
    commands.push({ command, args })
    if (command === 'browser_preview_choose_document_html') {
      if (!args || !('requestId' in args) || typeof args.requestId !== 'string')
        throw new Error('Missing native request identity')
      chooserRequests.push(args.requestId)
      return (await selected) as T
    }
    if (command === 'browser_preview_open_document_html' || command === 'browser_preview_open')
      return status as T
    return undefined as T
  }
  const bridge = createBrowserPreviewNative(
    () => ({
      bounds: { x: 0, y: 0, width: 390, height: 600 },
      zoom: 1,
      viewport: { width: 390, height: 600 }
    }),
    callNative,
    undefined,
    () => document
  )
  const preview = createBrowserPreviewController(bridge.native, () => ({
    isCurrent: () => true,
    place: async () => undefined
  }))
  let disposed = false
  try {
    preview.address.value = address
    const opening = preview.navigate()
    const first = commands[0]
    expect(first?.command).toBe('browser_preview_choose_document_html')
    expect(first?.args).toMatchObject({ document, address })
    expect(preview.status.value).toBeNull()

    document = '/owned/Second.pen'
    bridge.invalidateDocumentHTML()
    expect(commands[1]).toEqual({
      command: 'browser_preview_discard_document_html',
      args: { requestId: expect.any(String) }
    })
    expect(commands[1]?.args).toMatchObject({ requestId: chooserRequests[0] })
    chooser.resolve(true)
    await opening
    expect(commands.some(({ command }) => command === 'browser_preview_open_document_html')).toBe(
      false
    )

    selected = Promise.resolve(false)
    await preview.navigate()
    expect(preview.status.value).toBeNull()
    expect(preview.error.value).toBe('')

    selected = Promise.resolve(true)
    await preview.navigate()
    expect(preview.status.value).toEqual(status)
    expect(preview.address.value).toBe(address)
    const request = commands.at(-1)
    expect(request?.command).toBe('browser_preview_open_document_html')
    expect(request?.args).toMatchObject({ requestId: chooserRequests[2] })
    await preview.clearPage()
    expect(preview.status.value).toBeNull()
    expect(commands.at(-2)?.args).toMatchObject({ requestId: chooserRequests[2] })
    expect(commands.at(-1)?.args).toEqual({ action: 'close' })
    expect(commands.some(({ command }) => command === 'browser_preview_open')).toBe(false)

    const lateChooser = createDeferred<boolean>()
    selected = lateChooser.promise
    preview.address.value = address
    const lateOpen = preview.navigate()
    preview.dispose()
    await bridge.dispose()
    disposed = true
    expect(commands.at(-2)?.args).toMatchObject({ requestId: chooserRequests[3] })
    expect(commands.at(-1)?.args).toEqual({ action: 'close' })
    lateChooser.resolve(true)
    await lateOpen
    expect(
      commands.filter(({ command }) => command === 'browser_preview_open_document_html')
    ).toHaveLength(1)
  } finally {
    if (!disposed) await bridge.dispose()
  }
}

test.each(['./site/local.html', '../Shared%20Site/parent.html'])(
  'a document HTML address waits for consent and discards a late selection on switch (%s)',
  assertDocumentHTMLConsent
)

test('the native bridge retains exact authorized file identity for imports and picker replies', async () => {
  const url = 'file:///design/owned-export.html'
  let responseURL = url
  const status = { url, title: 'Export', width: 390, height: 600, captureAvailable: true }
  const callNative: typeof invoke = async <T>(
    command: string,
    args?: Parameters<typeof invoke>[1]
  ): Promise<T> => {
    const requestId =
      args && typeof args === 'object' && 'requestId' in args ? args.requestId : undefined
    let response: unknown = status
    if (command === 'browser_preview_extract' || command === 'browser_preview_picker') {
      if (typeof requestId !== 'string') throw new Error('Missing native request identity')
      response =
        command === 'browser_preview_extract'
          ? { ...extractedFixture(), url: responseURL, requestId }
          : { url: responseURL, requestId, picking: true, pick: null, action: null }
    }
    return response as T
  }
  const bridge = createBrowserPreviewNative(
    () => ({
      bounds: { x: 0, y: 0, width: 390, height: 600 },
      zoom: 1,
      viewport: { width: 390, height: 600 }
    }),
    callNative,
    (input) => (input === url ? url : undefined)
  )
  try {
    await bridge.native.open(url, PREVIEW_PRESETS[0])
    expect((await bridge.native.extract(url)).url).toBe(url)
    expect((await bridge.picker(url, 'start'))?.url).toBe(url)
    responseURL = 'file:///design/another.html'
    await expect(bridge.native.extract(url)).rejects.toThrow()
    await expect(bridge.picker(url, 'read')).rejects.toThrow()
  } finally {
    await bridge.dispose()
  }
})

test('a dock overlay pauses picker reads and keeps the selected element', async () => {
  let visible = true
  const png = await Bun.file(testPath('fixtures/vectorize/python_logo.png')).arrayBuffer()
  const status = {
    url: 'https://example.test/',
    title: 'Page',
    width: 390,
    height: 600,
    captureAvailable: true
  }
  const commands: string[] = []
  const selection = {
    tag: 'section',
    id: 'target',
    classes: '',
    styles: {},
    box: { x: 8, y: 8, width: 120, height: 36 },
    path: [{ tag: 'section', id: 'target' }]
  }
  const callNative: typeof invoke = async <T>(
    command: string,
    args?: Parameters<typeof invoke>[1]
  ): Promise<T> => {
    commands.push(command)
    if (command === 'browser_preview_picker' && args && 'requestId' in args)
      return {
        requestId: args.requestId,
        url: status.url,
        picking: false,
        pick: selection,
        action: null
      } as T
    return (command === 'browser_preview_backdrop' ? png : status) as T
  }
  const bridge = createBrowserPreviewNative(
    () =>
      visible
        ? {
            bounds: { x: 0, y: 0, width: 390, height: 600 },
            zoom: 1,
            viewport: { width: 390, height: 600 }
          }
        : null,
    callNative
  )
  await expect(bridge.native.backdrop(status.url)).rejects.toThrow()
  await bridge.native.open(status.url, PREVIEW_PRESETS[0])
  const picker = createBrowserPickerController(
    bridge.picker,
    () => status.url,
    () => false,
    () => undefined
  )
  await picker.start()
  const original = picker.state.value
  expect(original?.pick?.id).toBe('target')
  const queuedRead = picker.refresh()
  visible = false
  await queuedRead
  await picker.refresh()
  expect(picker.error.value).toBe('')
  expect(picker.state.value).toBe(original)
  expect(await bridge.native.backdrop(status.url)).toEqual(new Uint8Array(png))
  await expect(bridge.native.capture(status.url)).rejects.toThrow()
  await expect(bridge.native.clearSiteData(status.url)).rejects.toThrow()
  expect(commands).toEqual([
    'browser_preview_open',
    'browser_preview_picker',
    'browser_preview_backdrop'
  ])
  visible = true
  await picker.refresh()
  expect(commands.at(-1)).toBe('browser_preview_picker')
  expect(picker.state.value?.pick?.id).toBe('target')
  await bridge.dispose()
  await expect(bridge.native.backdrop(status.url)).rejects.toThrow()
})

test('closing a still-opening dock precedes another document opening its preview', async () => {
  const pending = createDeferred<unknown>()
  const commands: string[] = []
  const status = {
    url: 'https://example.test/',
    title: 'fixture',
    width: 390,
    height: 600,
    captureAvailable: true,
    loading: false
  }
  const callNative: typeof invoke = async <T>(command: string): Promise<T> => {
    commands.push(command)
    if (commands.length === 1) return (await pending.promise) as T
    return (
      command === 'browser_preview_open' || command === 'browser_preview_status'
        ? status
        : undefined
    ) as T
  }
  const bounds = () => ({
    bounds: { x: 800, y: 100, width: 390, height: 600 },
    zoom: 1,
    viewport: { width: 390, height: 600 }
  })
  const first = createBrowserPreviewNative(bounds, callNative)
  const opening = first.native.open(status.url, PREVIEW_PRESETS[0])
  await new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
  const closing = first.dispose()
  const second = createBrowserPreviewNative(bounds, callNative)
  const reopened = second.native.open(status.url, PREVIEW_PRESETS[0])
  pending.resolve(status)
  await Promise.all([opening, closing, reopened])
  expect(commands).toEqual([
    'browser_preview_open',
    'browser_preview_status',
    'browser_preview_action',
    'browser_preview_open'
  ])
  expect(await closing).toEqual(status)
  await second.dispose()
})

test('a failed closing snapshot still destroys the child', async () => {
  const commands: string[] = []
  const callNative: typeof invoke = async <T>(command: string): Promise<T> => {
    commands.push(command)
    if (command === 'browser_preview_open')
      return {
        url: 'https://example.test/',
        title: '',
        width: 390,
        height: 600,
        captureAvailable: true,
        loading: false
      } as T
    return undefined as T
  }
  const bridge = createBrowserPreviewNative(
    () => ({
      bounds: { x: 0, y: 0, width: 390, height: 600 },
      zoom: 1,
      viewport: { width: 390, height: 600 }
    }),
    callNative
  )
  await bridge.native.open('https://example.test/', PREVIEW_PRESETS[0])
  await expect(bridge.dispose()).rejects.toThrow()
  expect(commands).toEqual([
    'browser_preview_open',
    'browser_preview_status',
    'browser_preview_action'
  ])
})

test('an unopened dock never adopts another document’s native page', async () => {
  const commands: string[] = []
  const callNative: typeof invoke = async <T>(command: string): Promise<T> => {
    commands.push(command)
    throw new Error('Foreign page must not be read')
  }
  const bridge = createBrowserPreviewNative(() => null, callNative)
  expect(await bridge.native.status()).toBeNull()
  expect(commands).toEqual([])
})

test('dock disposal cancels a screenshot before the queued status and close operations', async () => {
  const started = createDeferred<undefined>()
  const capture = createDeferred<unknown>()
  const commands: string[] = []
  const status = {
    url: 'https://example.test/',
    title: 'Page',
    width: 390,
    height: 600,
    captureAvailable: true,
    loading: false
  }
  const callNative: typeof invoke = async <T>(
    command: string,
    args?: Parameters<typeof invoke>[1]
  ): Promise<T> => {
    const label =
      command === 'browser_preview_action' && args && typeof args === 'object' && 'action' in args
        ? String(args.action)
        : command
    commands.push(label)
    if (command === 'browser_preview_screenshot') {
      started.resolve(undefined)
      return (await capture.promise) as T
    }
    if (label === 'cancelcapture') capture.reject(new Error('cancelled'))
    return (
      command === 'browser_preview_open' || command === 'browser_preview_status'
        ? status
        : undefined
    ) as T
  }
  const bridge = createBrowserPreviewNative(
    () => ({
      bounds: { x: 0, y: 0, width: 390, height: 600 },
      zoom: 1,
      viewport: { width: 390, height: 600 }
    }),
    callNative
  )
  await bridge.native.open(status.url, PREVIEW_PRESETS[0])
  const result = bridge.native.capture(status.url, 'full').catch(String)
  await started.promise
  const closing = bridge.dispose()
  expect(await result).toContain('cancelled')
  await closing
  expect(commands).toEqual([
    'browser_preview_open',
    'browser_preview_screenshot',
    'cancelcapture',
    'browser_preview_status',
    'close'
  ])
})

test('saved dock history is offered only on the first matching native open', async () => {
  const url = 'http://127.0.0.1:61872/orchid/second'
  const other = 'http://127.0.0.1:61872/citrus/first'
  const requests: Array<Parameters<typeof invoke>[1]> = []
  const callNative: typeof invoke = async <T>(
    command: string,
    args?: Parameters<typeof invoke>[1]
  ): Promise<T> => {
    if (command === 'browser_preview_open') {
      requests.push(args)
      return { url, title: 'Orchid', width: 390, height: 600, captureAvailable: true } as T
    }
    return undefined as T
  }
  const viewport = () => ({
    bounds: { x: 0, y: 0, width: 390, height: 600 },
    zoom: 1,
    viewport: { width: 390, height: 600 }
  })
  const preset = PREVIEW_PRESETS[0]
  const first = createBrowserPreviewNative(viewport, callNative)
  const history = {
    entries: [
      { url: other, offset: null },
      { url, offset: [0, 740] as [number, number] }
    ],
    index: 1
  }
  first.restoreRestart(history)
  await first.native.open(url, preset)
  await first.native.open(url, preset)
  const second = createBrowserPreviewNative(viewport, callNative)
  second.restoreRestart(history)
  await second.native.open(other, preset)
  await second.native.open(url, preset)

  expect(requests.map((request) => request && 'restartHistory' in request)).toEqual([
    true,
    false,
    false,
    false
  ])
  expect(requests[0]).toMatchObject({ url, restartHistory: history })
})
