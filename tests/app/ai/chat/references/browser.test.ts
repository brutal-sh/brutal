import { expect, test } from 'bun:test'

import { browserShareMetadata, sharedBrowserIds } from '@/app/ai/chat/references/browser'
import { sharedBrowserTool } from '@/app/ai/tools/browser'

test('only explicit browser shares authorize a live read', async () => {
  const ordinary = '[Citrus](brutal://node/citrus)'
  const explicit = '[Orchid](brutal://browser/orchid)'
  expect(browserShareMetadata(ordinary)).toBeUndefined()
  const metadata = browserShareMetadata(`${ordinary}\n${explicit}\n${explicit}`)
  expect(sharedBrowserIds(metadata)).toEqual(['orchid'])

  let reads = 0
  const allowed = new Map([
    [
      'orchid',
      async () => {
        reads++
        return 'Orchid checkout'
      }
    ]
  ])
  const tool = sharedBrowserTool(() => allowed)
  const options = { toolCallId: 'live-read', messages: [], context: {} }
  expect(await tool.execute?.({ id: 'citrus' }, options)).toMatchObject({
    error: expect.any(String)
  })
  expect(reads).toBe(0)
  expect(await tool.execute?.({ id: 'orchid' }, options)).toEqual({
    id: 'orchid',
    pageText: 'Orchid checkout'
  })

  allowed.clear()
  expect(await tool.execute?.({ id: 'orchid' }, options)).toMatchObject({
    error: expect.any(String)
  })
  expect(reads).toBe(1)
})
