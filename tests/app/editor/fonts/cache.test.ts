import { expect, spyOn, test } from 'bun:test'

import * as v from 'valibot'

import * as cache from '@/app/cache'
import { createTauriDownloadedFontCache } from '@/app/editor/fonts/cache'

test('keeps both faces available when web downloads finish together', async () => {
  const json = new Map<string, unknown>()
  const bytes = new Map<string, ArrayBuffer>()
  let overlapWrites = false
  const readJSON = spyOn(cache, 'readCacheJSON').mockImplementation(async (key, schema) => {
    const parsed = v.safeParse(schema, json.get(key))
    if (overlapWrites) await Bun.sleep(40)
    return parsed.success ? parsed.output : null
  })
  const writeJSON = spyOn(cache, 'writeCacheJSON').mockImplementation(async (key, value) => {
    json.set(key, structuredClone(value))
  })
  const readBytes = spyOn(cache, 'readCacheBytes').mockImplementation(
    async (key) => bytes.get(key) ?? null
  )
  const writeBytes = spyOn(cache, 'writeCacheBytes').mockImplementation(async (key, value) => {
    bytes.set(key, value)
  })
  try {
    const fonts = createTauriDownloadedFontCache()
    const regular = new Uint8Array([1, 2, 3]).buffer
    const bold = new Uint8Array([4, 5, 6]).buffer
    await fonts.write('Already Cached', 'Regular', regular)
    overlapWrites = true
    await Promise.all([
      fonts.write('Test Regular', 'Regular', regular),
      fonts.write('Test Bold', 'Bold', bold)
    ])
    overlapWrites = false
    const reopened = createTauriDownloadedFontCache()
    expect(await reopened.read('Test Regular', 'Regular')).toEqual(regular)
    expect(await reopened.read('Test Bold', 'Bold')).toEqual(bold)
  } finally {
    for (const spy of [readJSON, writeJSON, readBytes, writeBytes]) spy.mockRestore()
  }
})
