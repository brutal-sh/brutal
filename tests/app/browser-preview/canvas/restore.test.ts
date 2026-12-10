import { expect, test } from 'bun:test'

import type { invoke } from '@tauri-apps/api/core'

import {
  OPEN_PENCIL_PLUGIN_DATA,
  pluginDataEntry,
  readPluginData
} from '@open-pencil/scene-graph/plugin-data'

import {
  createCanvasBrowserSession,
  withBrowserStartURL
} from '@/app/browser-preview/canvas/layers'

const url = 'http://127.0.0.1:8000/same'
const placement = {
  bounds: { x: 20, y: 30, width: 360, height: 300 },
  viewport: { width: 360, height: 300 }
}

test('sends each saved viewport once on first placement, even with identical URLs', async () => {
  const calls: unknown[] = []
  const callNative: typeof invoke = async <T>(
    command: string,
    args?: Parameters<typeof invoke>[1]
  ) => {
    if (command === 'canvas_browser_sync') calls.push(args)
    return undefined as T
  }
  const first = { scrollX: 40, scrollY: 320 }
  const second = { scrollX: 160, scrollY: 720, zoom: 1.25 }
  const a = createCanvasBrowserSession(url, callNative, first)
  const b = createCanvasBrowserSession(url, callNative, { ...second, deviceId: 'mobile' })
  await a.sync('offscreen')
  await b.sync(placement)
  await a.sync(placement)
  await b.sync(null)
  await b.sync(placement)
  await a.sync({ ...placement, bounds: { ...placement.bounds, x: 100 } })
  expect(calls).toHaveLength(6)
  expect(calls[1]).toMatchObject({ session: b.id, initialViewport: second })
  expect(calls[2]).toMatchObject({ session: a.id, initialViewport: first })
  for (const i of [0, 3, 4, 5]) expect(calls[i]).not.toHaveProperty('initialViewport')
  expect(calls[1]).not.toHaveProperty('initialViewport.deviceId')
})

test('retries restoration only until the first successful placement', async () => {
  const calls: unknown[] = []
  const callNative: typeof invoke = async <T>(
    command: string,
    args?: Parameters<typeof invoke>[1]
  ) => {
    if (command === 'canvas_browser_sync') {
      calls.push(args)
      if (calls.length === 1) throw new Error('No view yet')
    }
    return undefined as T
  }
  const saved = { scrollY: 320 }
  const session = createCanvasBrowserSession(url, callNative, saved)
  await expect(session.sync(placement)).rejects.toThrow('No view yet')
  await session.sync(placement)
  await session.hideForTabClose()
  await session.resumeAfterTabCloseCancelled()
  expect(calls).toHaveLength(5)
  expect(calls[0]).toMatchObject({ initialViewport: saved })
  expect(calls[1]).toMatchObject({ placement: null })
  expect(calls[2]).toMatchObject({ initialViewport: saved })
  expect(calls[4]).not.toHaveProperty('initialViewport')
})

test('changing a start URL drops only page-specific scroll offsets and keeps the undo source', () => {
  const { canvasBrowserUrl, canvasBrowserViewport } = OPEN_PENCIL_PLUGIN_DATA
  const saved = { scrollX: 140, scrollY: 620, zoom: 1.25, deviceId: 'mobile' }
  const other = { pluginId: 'another-plugin', key: 'tag', value: 'keep' }
  const original = [
    pluginDataEntry(canvasBrowserUrl, url),
    pluginDataEntry(canvasBrowserViewport, saved),
    other
  ]
  const next = withBrowserStartURL(original, url + '/different')
  expect(readPluginData(next, canvasBrowserUrl)).toBe(url + '/different')
  expect(readPluginData(next, canvasBrowserViewport)).toEqual({ zoom: 1.25, deviceId: 'mobile' })
  expect(next).toContainEqual(other)
  expect(readPluginData(original, canvasBrowserViewport)).toEqual(saved)
  expect(withBrowserStartURL(original, url)).toBe(original)
  const scrollOnly = [
    pluginDataEntry(canvasBrowserUrl, url),
    pluginDataEntry(canvasBrowserViewport, { scrollY: 320 })
  ]
  expect(
    readPluginData(withBrowserStartURL(scrollOnly, url + '/different'), canvasBrowserViewport)
  ).toBeUndefined()
})
