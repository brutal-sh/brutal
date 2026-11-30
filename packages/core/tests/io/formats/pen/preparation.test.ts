import { expect, test } from 'bun:test'

import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'

const io = new IORegistry(BUILTIN_IO_FORMATS)
const input = {
  name: 'artwork.pen',
  data: new TextEncoder().encode(
    JSON.stringify({
      version: '2.21',
      children: [
        {
          id: 'artwork',
          type: 'frame',
          width: 240,
          height: 100,
          layout: 'none',
          children: [
            {
              id: 'art',
              type: 'path',
              width: 100,
              height: 60,
              geometry: 'M0 60 C20 0 80 0 100 60',
              viewBox: [0, 0, 100, 60]
            }
          ]
        }
      ]
    })
  )
}

test('a cancelled Pen read does not return a prepared graph', async () => {
  const controller = new AbortController()
  controller.abort()

  await expect(io.readDocument({ ...input, signal: controller.signal })).rejects.toThrow(
    controller.signal.reason
  )
})

test('a Pen read releases input before yielding and retains the authored path on completion', async () => {
  let yields = 0
  const source = {
    ...input,
    releaseInputBytes() {
      this.data = new Uint8Array(0)
    }
  }
  const result = await io.readDocument(source, {
    async yieldToHost() {
      expect(source.data.byteLength).toBe(0)
      yields++
    }
  })
  expect(yields).toBeGreaterThan(0)
  expect(result.graph.getNode('artwork')?.childIds).toEqual(['art'])
  expect(result.graph.getNode('art')?.vectorNetwork?.segments).toHaveLength(1)
})

test('closing the tab while Pen preparation yields cancels the read', async () => {
  const controller = new AbortController()

  await expect(
    io.readDocument(
      { ...input, signal: controller.signal },
      {
        async yieldToHost() {
          controller.abort()
        }
      }
    )
  ).rejects.toThrow('operation was aborted')
})
