import { expect, test } from 'bun:test'

import { encode, toUint8Array } from 'js-base64'

import { createEditor } from '@open-pencil/core'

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

test('pastes authorized Pen image bytes and editable layers as one undoable change', async () => {
  const url = 'file:///chosen/images/Logo%20one.png'
  const unrelated = 'https://example.invalid/logo.png'
  const payload = encode(
    JSON.stringify({
      remoteData: {
        nodes: [
          {
            type: 'frame',
            id: 'frame',
            width: 100,
            height: 100,
            children: [url, unrelated].map((source, index) => ({
              type: 'rectangle',
              id: `shape-${index}`,
              name: `Image ${index}`,
              width: 20,
              height: 20,
              fill: { type: 'image', url: source }
            }))
          }
        ]
      }
    })
  )
  const png = toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVQIHWP4DwABAgEAV7mQnQAAAABJRU5ErkJggg=='
  )
  const editor = createEditor()
  const page = editor.state.currentPageId
  const html = `<span data-pen-node-clipboard="${payload}"></span>`
  await editor.pasteFromHTML(html, undefined, {
    penClipboard: {
      isCurrent: () => true,
      resolveImages: async (urls) => {
        expect(urls).toEqual([url])
        return new Map([[url, png]])
      }
    }
  })
  const frame = editor.graph.getChildren(page)[0]
  const [recovered, unavailable] = editor.graph.getChildren(frame.id)
  expect(recovered.fills[0]).toMatchObject({ type: 'IMAGE' })
  expect(editor.graph.images.get(recovered.fills[0].imageHash ?? '')).toEqual(png)
  expect(recovered.fills[0].imageSource).toBeUndefined()
  expect(unavailable.fills).toEqual([])
  editor.undo.undo()
  expect(editor.graph.getChildren(page)).toEqual([])
})
