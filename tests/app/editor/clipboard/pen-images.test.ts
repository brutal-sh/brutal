import { expect, test } from 'bun:test'

import { readChosenPenClipboardImages } from '@/app/editor/clipboard/paste/pen-images'

test('a chosen Pen file authorizes reads only for its declared matching images', async () => {
  const approved = 'file:///chosen/images/Logo%20one.png'
  const urls = [
    approved,
    'file:///chosen/images/not-declared.png',
    'file:///other/images/Logo%20one.png',
    'file://other/chosen/images/Logo%20one.png',
    'file:///chosen/images/%2E%2E/%2E%2E/other/images/Logo%20one.png'
  ]
  const source = new TextEncoder().encode(
    JSON.stringify({
      children: [
        {
          type: 'rectangle',
          id: 'image',
          width: 14,
          height: 14,
          fill: { type: 'image', url: './images/Logo%20one.png' }
        }
      ]
    })
  )
  const image = new Uint8Array([1, 2, 3])
  const reads: string[] = []
  const result = await readChosenPenClipboardImages(
    urls,
    '/chosen/source.pen',
    source,
    async (path) => {
      reads.push(path)
      return image
    },
    () => true
  )
  expect(reads).toEqual(['./images/Logo one.png'])
  expect([...result]).toEqual([[approved, image]])
})
