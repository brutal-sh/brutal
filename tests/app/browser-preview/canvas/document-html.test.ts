import { expect, test } from 'bun:test'

import type { invoke } from '@tauri-apps/api/core'

import type { Editor } from '@open-pencil/core'

import { createCanvasBrowserSession } from '@/app/browser-preview/canvas/layers'
import { createCanvasBrowserPool } from '@/app/browser-preview/canvas/sessions'
import { createDeferred } from '@/app/runtime/deferred'

import { asDouble } from '#tests/helpers/doubles'

const address = './site/local.html'
const placement = {
  bounds: { x: 25, y: 25, width: 430, height: 300 },
  viewport: { width: 430, height: 300 }
}

test('local canvas stills expire with the owning folder approval', async () => {
  const pending = createDeferred<ArrayBuffer>()
  const captures: unknown[] = []
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const callNative: typeof invoke = async <T>(
    command: string,
    args?: Parameters<typeof invoke>[1]
  ): Promise<T> => {
    if (command === 'browser_preview_choose_document_html') return true as T
    if (command === 'canvas_browser_frame') {
      captures.push(args)
      return (captures.length === 4 ? await pending.promise : png.buffer) as T
    }
    return undefined as T
  }
  const session = createCanvasBrowserSession(address, callNative)
  await expect(session.captureFrame()).rejects.toThrow()
  expect(captures).toEqual([])
  expect(await session.authorizeDocumentHTML('/owned/View.pen', () => true)).toBe(true)
  await session.sync(placement)
  await expect(session.captureFrame('attachment')).rejects.toThrow()
  for (const frame of ['backdrop', 'parked', 'parked-fallback'] as const) {
    expect(await session.captureFrame(frame)).toEqual(png)
    expect(captures.at(-1)).toMatchObject({ frame, session: expect.any(String) })
  }
  const outdated = session.captureFrame('parked').catch((error: unknown) => error)
  expect(captures).toHaveLength(4)
  await session.closeDocumentHTML()
  pending.resolve(png.buffer)
  expect(await outdated).toBeInstanceOf(Error)
  await expect(session.captureFrame('parked')).rejects.toThrow()
  expect(captures).toHaveLength(4)
})

test('canvas consent is fresh after reopen and waits for serialized native close', async () => {
  const firstConsent = createDeferred<boolean>()
  const firstChooser = createDeferred<undefined>()
  const firstClose = createDeferred<undefined>()
  const closeStarted = createDeferred<undefined>()
  const choices: string[] = []
  const closed: string[] = []
  const opened: string[] = []
  const discarded: string[] = []
  const callNative: typeof invoke = async <T>(
    command: string,
    args?: Parameters<typeof invoke>[1]
  ): Promise<T> => {
    if (command === 'browser_preview_choose_document_html') {
      if (!args || !('requestId' in args) || typeof args.requestId !== 'string')
        throw new Error('Missing canvas authorization identity')
      choices.push(args.requestId)
      expect(args).toMatchObject({
        address,
        canvasSession: expect.any(String),
        document: choices.length === 1 ? '/owned/First.pen' : '/owned/Reopened.pen'
      })
      if (choices.length === 1) {
        firstChooser.resolve(undefined)
        return (await firstConsent.promise) as T
      }
      return true as T
    }
    if (command === 'browser_preview_discard_document_html') {
      if (args && 'requestId' in args && typeof args.requestId === 'string')
        discarded.push(args.requestId)
    }
    if (command === 'canvas_browser_sync') {
      if (args && 'documentRequestId' in args && typeof args.documentRequestId === 'string')
        opened.push(args.documentRequestId)
    }
    if (
      command === 'canvas_browser_action' &&
      args &&
      'session' in args &&
      typeof args.session === 'string'
    ) {
      closed.push(args.session)
      if (closed.length === 1) {
        closeStarted.resolve(undefined)
        await firstClose.promise
      }
    }
    return undefined as T
  }
  const session = createCanvasBrowserSession(address, callNative)
  await session.sync(placement)
  expect(opened).toEqual([])
  const first = session.authorizeDocumentHTML('/owned/First.pen', () => true)
  await firstChooser.promise

  const closing = session.closeDocumentHTML()
  await closeStarted.promise
  expect(discarded).toEqual(choices)
  const reopened = session.authorizeDocumentHTML('/owned/Reopened.pen', () => true)
  expect(choices).toHaveLength(1)
  firstClose.resolve(undefined)
  await closing
  expect(await reopened).toBe(true)
  firstConsent.resolve(true)
  expect(await first).toBe(false)
  await session.sync(placement)
  expect(choices).toHaveLength(2)
  expect(choices[0]).not.toBe(choices[1])
  expect(opened).toEqual([choices[1]])
  await session.dispose()
  expect(closed).toHaveLength(2)
  expect(discarded).toContain(choices[1])
})

test('a restored local canvas tile requires explicit consent on each open', async () => {
  let documentPath = '/owned/First.pen'
  const oldChoice = createDeferred<boolean>()
  const oldChooserOpened = createDeferred<undefined>()
  const choices: unknown[] = []
  const displayed: unknown[] = []
  const callNative: typeof invoke = async <T>(
    command: string,
    args?: Parameters<typeof invoke>[1]
  ): Promise<T> => {
    if (command === 'browser_preview_choose_document_html') {
      choices.push(args)
      if (choices.length === 2) {
        oldChooserOpened.resolve(undefined)
        return (await oldChoice.promise) as T
      }
      return (choices.length > 1) as T
    }
    if (command === 'canvas_browser_sync') displayed.push(args)
    return undefined as T
  }
  const pool = createCanvasBrowserPool(asDouble<Editor>({}))
  const stop = pool.registerDocumentSource(() => documentPath)
  pool.adopt('tile', address, createCanvasBrowserSession(address, callNative))
  const lease = pool.acquire('tile', address)
  await lease.session.sync(placement)
  expect(lease.live.value).toBe(false)
  expect(choices).toEqual([])

  lease.live.value = true
  await lease.session.sync(placement)
  expect(lease.live.value).toBe(false)
  expect(displayed).toEqual([])

  lease.live.value = true
  const obsolete = lease.session.sync(placement)
  await oldChooserOpened.promise
  documentPath = '/owned/Second.pen'
  pool.invalidateDocumentHTML()
  lease.live.value = true
  await lease.session.sync(placement)
  oldChoice.resolve(true)
  await obsolete
  expect(lease.live.value).toBe(true)
  expect(choices).toEqual([
    expect.objectContaining({ address, document: '/owned/First.pen' }),
    expect.objectContaining({ address, document: '/owned/First.pen' }),
    expect.objectContaining({ address, document: '/owned/Second.pen' })
  ])
  expect(displayed).toHaveLength(1)
  expect(displayed[0]).toMatchObject({ placement })

  stop()
  expect(lease.live.value).toBe(false)
  lease.release()
  pool.dispose()
})

test('attached local navigation waits for explicit folder approval and drops a late choice', async () => {
  const document = '/owned/Project/Design.pen'
  const second = '../Citrus/parent.html'
  const events: { command: string; args: unknown }[] = []
  const pickerOpened = createDeferred<undefined>()
  const lateChoice = createDeferred<boolean>()
  let pickerResult = true
  let hold = false
  const callNative: typeof invoke = async <T>(
    command: string,
    args?: Parameters<typeof invoke>[1]
  ): Promise<T> => {
    events.push({ command, args })
    if (command === 'browser_preview_choose_document_html') {
      if (hold) {
        pickerOpened.resolve(undefined)
        return (await lateChoice.promise) as T
      }
      return pickerResult as T
    }
    if (command === 'canvas_browser_navigate' && args && 'url' in args) {
      return (args.url === address ||
        ('documentRequestId' in args && typeof args.documentRequestId === 'string')) as T
    }
    return undefined as T
  }
  const session = createCanvasBrowserSession(address, callNative)
  expect(await session.authorizeDocumentHTML(document, () => true)).toBe(true)
  await session.sync(placement)
  events.length = 0

  expect(await session.navigateDocumentHTML(document, address, () => true)).toBe(true)
  expect(events.map(({ command }) => command)).toEqual(['canvas_browser_navigate'])

  events.length = 0
  pickerResult = false
  expect(await session.navigateDocumentHTML(document, second, () => true)).toBe(false)
  expect(events.map(({ command }) => command)).toEqual([
    'canvas_browser_navigate',
    'browser_preview_choose_document_html',
    'browser_preview_discard_document_html'
  ])

  events.length = 0
  pickerResult = true
  expect(await session.navigateDocumentHTML(document, second, () => true)).toBe(true)
  expect(events).toEqual([
    { command: 'canvas_browser_navigate', args: expect.objectContaining({ url: second }) },
    {
      command: 'browser_preview_choose_document_html',
      args: expect.objectContaining({ address: second, document, requestId: expect.any(String) })
    },
    {
      command: 'canvas_browser_navigate',
      args: expect.objectContaining({ url: second, documentRequestId: expect.any(String) })
    }
  ])

  events.length = 0
  hold = true
  let current = true
  const late = session.navigateDocumentHTML(document, '../Third/other.html', () => current)
  await pickerOpened.promise
  current = false
  await session.cancelDocumentHTMLNavigation()
  lateChoice.resolve(true)
  expect(await late).toBe(false)
  expect(events.filter(({ command }) => command === 'canvas_browser_navigate')).toHaveLength(1)
  await session.dispose()
})

test('a rejected local document confirmation leaves the tile ready for a fresh attempt', async () => {
  const choices: string[] = []
  const opened: string[] = []
  const wrongDocument = 'Choose the document already open in Brutal.'
  const callNative: typeof invoke = async <T>(
    command: string,
    args?: Parameters<typeof invoke>[1]
  ): Promise<T> => {
    if (command === 'browser_preview_choose_document_html') {
      if (!args || !('requestId' in args) || typeof args.requestId !== 'string')
        throw new Error('Missing canvas authorization identity')
      choices.push(args.requestId)
      if (choices.length === 1) throw new Error(wrongDocument)
      return true as T
    }
    if (command === 'canvas_browser_sync' && args && 'documentRequestId' in args) {
      if (typeof args.documentRequestId === 'string') opened.push(args.documentRequestId)
    }
    return undefined as T
  }
  const pool = createCanvasBrowserPool(asDouble<Editor>({}))
  const stop = pool.registerDocumentSource(() => '/owned/Design.pen')
  pool.adopt('tile', address, createCanvasBrowserSession(address, callNative))
  const lease = pool.acquire('tile', address)
  try {
    lease.live.value = true
    await lease.session.sync(placement)
    expect(lease.permissionError.value).toBe(wrongDocument)
    expect(lease.live.value).toBe(false)
    expect(opened).toEqual([])

    lease.live.value = true
    expect(lease.permissionError.value).toBe('')
    await lease.session.sync(placement)
    expect(lease.live.value).toBe(true)
    expect(choices).toHaveLength(2)
    expect(choices[0]).not.toBe(choices[1])
    expect(opened).toEqual([choices[1]])
  } finally {
    stop()
    lease.release()
    pool.dispose()
  }
})
