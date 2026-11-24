import { expect, test } from 'bun:test'

import { encode } from 'js-base64'

import { hasPenClipboardHTML, readPenClipboard } from '#core/clipboard/pen'

test('recognizes a Pen node payload and refuses its external asset reference', async () => {
  const payload = encode(
    JSON.stringify({
      sourceURI: 'file:///somewhere/clipboard.pen',
      remoteData: {
        nodes: [
          {
            type: 'rectangle',
            id: 'image',
            width: 48,
            height: 48,
            fill: { type: 'image', url: 'not-on-the-clipboard.png' }
          }
        ]
      }
    })
  )
  const html = `<span data-pen-node-clipboard="${payload}">Node ID: image</span>`
  expect(hasPenClipboardHTML(html)).toBe(true)
  expect(hasPenClipboardHTML('<span data-pen-property-clipboard="test">Property</span>')).toBe(
    false
  )
  expect(hasPenClipboardHTML('<p>Ordinary HTML</p>')).toBe(false)
  await expect(readPenClipboard(html, {})).rejects.toThrow('files that are not on the clipboard')
})

test('refuses a pasted Pen script with a source file before it reaches the editor', async () => {
  const payload = encode(
    JSON.stringify({
      remoteData: {
        nodes: [{ type: 'script', id: 'script', scriptUri: './component.js' }]
      }
    })
  )
  await expect(
    readPenClipboard(`<span data-pen-node-clipboard="${payload}"></span>`, {})
  ).rejects.toThrow('files that are not on the clipboard')
})
