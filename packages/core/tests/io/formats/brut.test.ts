import { expect, test } from 'bun:test'

import { BUILTIN_IO_FORMATS } from '#core/io/formats'
import { IORegistry } from '#core/io/registry'

const io = new IORegistry(BUILTIN_IO_FORMATS)

function readBrut(text: string) {
  return io.readDocument({ name: 'Design.brut', data: new TextEncoder().encode(text) })
}

test('opens a comment-bearing legacy .brut design', async () => {
  const { graph, sourceFormat } = await readBrut(`{
    // Earlier Brutal releases used the Pen document shape.
    "version": "2.22",
    "children": [
      { "id": "hero", "type": "rectangle", "name": "Hero", "width": 150, "height": 90 }
    ]
  }`)
  expect(sourceFormat).toBe('brut')
  expect(graph.getChildren(graph.getPages()[0].id)[0]).toMatchObject({
    name: 'Hero',
    width: 150,
    height: 90
  })
})

test('refuses an unknown native version and an invalid archive payload', async () => {
  await expect(readBrut('{"format":"brutal","version":2,"archive":"YQ=="}')).rejects.toThrow(
    'Unsupported Brutal document version.'
  )
  await expect(readBrut('{"format":"brutal","version":1,"archive":"%"}')).rejects.toThrow(
    'Invalid Brutal document archive.'
  )
})
