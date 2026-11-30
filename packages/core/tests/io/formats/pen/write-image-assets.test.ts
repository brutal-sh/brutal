import { expect, test } from 'bun:test'

import { expectDefined, getNodeOrThrow } from '#core-tests/helpers/assert'
import { toUint8Array } from 'js-base64'

import { parsePenDocument } from '@open-pencil/pen'

import { penFormat } from '#core/io/formats/pen/adapter'
import { IORegistry } from '#core/io/registry'

const png = toUint8Array(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADElEQVR4nGP8zwACAAYIAQFazwZIAAAAAElFTkSuQmCC'
)
const encode = (data: string) => new TextEncoder().encode(data)
const io = new IORegistry([penFormat])

test('Pen file output can carry image fills beside the document without changing crop or missing links', async () => {
  const transform = [2, 0, 0, 1, -0.5, 0]
  const { graph } = await io.readDocument({
    name: 'source.pen',
    data: encode(
      JSON.stringify({
        version: '2.22',
        children: ['crop.png', 'duplicate.png', 'missing.png'].map((url, index) => ({
          type: 'rectangle',
          id: `image-${index}`,
          width: 160,
          height: 120,
          fill: { type: 'image', url: `./${url}`, mode: 'stretch', transform, opacity: 0.6 }
        }))
      })
    ),
    readAsset: async (path) => (path.endsWith('missing.png') ? null : png)
  })
  const external = await io.writeDocument('pen', graph, { imageAssets: 'external' })
  expect(typeof external.data).toBe('string')
  if (typeof external.data !== 'string') throw new Error('Expected editable Pen JSON')

  expect(external.assets).toHaveLength(1)
  const asset = expectDefined(external.assets?.[0])
  expect(asset.path).toMatch(/^brutal-image-[a-f0-9]{40}\.png$/)
  expect(asset.content).toEqual(png)
  const parsed = parsePenDocument(external.data)
  const imagePaint = (url: string) => ({
    type: 'image',
    url,
    mode: 'stretch',
    transform,
    opacity: 0.6
  })
  expect(parsed.children.map((node) => node.fill)).toEqual([
    [expect.objectContaining(imagePaint(`./${asset.path}`))],
    [expect.objectContaining(imagePaint(`./${asset.path}`))],
    [expect.objectContaining(imagePaint('./missing.png'))]
  ])
  const { graph: reopened } = await io.readDocument({
    name: 'new-folder/result.pen',
    data: encode(external.data),
    readAsset: async (path) => (path.endsWith(asset.path) ? png : null)
  })
  const image = expectDefined(getNodeOrThrow(reopened, 'image-0').fills[0])
  const original = expectDefined(getNodeOrThrow(graph, 'image-0').fills[0])
  expect(image.imageHash).toBe(original.imageHash)
  expect(image.imageTransform).toEqual(original.imageTransform)
  expect(getNodeOrThrow(reopened, 'image-2').fills[0]?.imageSource?.url).toBe('./missing.png')
  expect((await io.writeDocument('pen', graph)).data).toContain('data:image/png;base64,')
})
