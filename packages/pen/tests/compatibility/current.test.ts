import { expect, test } from 'bun:test'

import {
  inspectPenCompatibility,
  parsePenDocument,
  parsePenFile,
  writePenDocument
} from '@open-pencil/pen'

const band = {
  type: 'rectangle',
  id: 'swatch',
  x: 25,
  y: 32,
  width: 100,
  height: 65,
  fill: '#2468A0'
}
const board = {
  type: 'frame',
  id: 'board',
  layout: 'none',
  width: 320,
  height: 200,
  children: [band]
}

function diagnostics(document: unknown) {
  return inspectPenCompatibility(parsePenDocument(JSON.stringify(document)))
}

test.each(['2.23', '2.24', '2.25'])(
  'opens, edits and writes unchanged shape contracts in %s',
  (version) => {
    const graph = parsePenFile(
      JSON.stringify({ version, fileToken: 'qa-token', children: [board] })
    )
    expect(graph.getNode('swatch')).toMatchObject({
      type: 'RECTANGLE',
      parentId: 'board',
      width: 100,
      height: 65
    })
    graph.updateNode('swatch', { width: 119 })
    const saved = writePenDocument(graph)
    expect(saved.fileToken).toBe('qa-token')
    expect(saved.children[0].children?.[0]).toMatchObject({
      ...band,
      width: 119,
      fill: [{ type: 'color', color: band.fill }]
    })
    expect(parsePenFile(JSON.stringify(saved)).getNode('swatch')?.width).toBe(119)
  }
)

test.each([
  [
    { type: 'browser', id: 'page', url: 'https://example.invalid' },
    'unsupported-node',
    '/children/0/type'
  ],
  [
    { type: 'variants', id: 'set', reusable: { State: ['Off', 'On'] } },
    'unsupported-node',
    '/children/0/type'
  ],
  [{ ...band, reusable: { State: 'On' } }, 'unsupported-component', '/children/0/reusable'],
  [{ ...board, reusable: { State: 'On' } }, 'unsupported-component', '/children/0/reusable'],
  [
    { type: 'ref', id: 'alias', ref: 'board', reusable: true },
    'unsupported-component',
    '/children/0/reusable'
  ],
  [{ ...band, variant: { State: 'On' } }, 'unsupported-field', '/children/0/variant'],
  [{ ...board, metadata: { type: 'unknown' } }, 'unsupported-field', '/children/0/metadata'],
  [{ ...board, layout: 'future' }, 'unsupported-field', '/children/0/layout'],
  [{ ...board, placeholder: true }, 'unsupported-field', '/children/0/placeholder'],
  [
    { ...band, fill: { type: 'color', color: '#FFFFFF', 'new/field': true } },
    'unsupported-field',
    '/children/0/fill/new~1field'
  ],
  [
    {
      ...band,
      fill: { type: 'gradient', colors: [{ color: '#111111', position: 0, curve: 'future' }] }
    },
    'unsupported-field',
    '/children/0/fill/colors/0/curve'
  ],
  [
    { type: 'note', id: 'n', color: '#AEDEFF', content: 'memo', reusable: true },
    'unsupported-component',
    '/children/0/reusable'
  ]
] as const)('reports the first exact incompatible field in a current file', (node, code, path) => {
  const document = { version: '2.25', children: [node] }
  expect(diagnostics(document)).toContainEqual(expect.objectContaining({ code, path }))
  expect(() => parsePenFile(JSON.stringify(document))).toThrow(path)
})

test('round-trips authored slide order in current frame metadata', () => {
  const metadata = { type: 'brutal:slide-order', order: 0 }
  const document = { version: '2.25', children: [{ ...board, metadata }] }
  expect(diagnostics(document)).toEqual([])
  expect(writePenDocument(parsePenFile(JSON.stringify(document))).children[0]?.metadata).toEqual(
    metadata
  )
})

test('distinguishes supported current Notes and empty optional collections from new root fields', () => {
  const document = {
    version: '2.25',
    children: [{ type: 'note', id: 'n', color: '#AEDEFF', content: 'memo' }],
    fonts: [],
    imports: {}
  }
  expect(diagnostics(document)).toEqual([])
  expect(parsePenFile(JSON.stringify(document)).getNode('n')).toBeDefined()
  expect(diagnostics({ ...document, newFeature: true })).toEqual([
    expect.objectContaining({ code: 'unsupported-field', path: '/newFeature' })
  ])
})

test('keeps unfamiliar variable kinds out of a current document', () => {
  const document = {
    version: '2.25',
    children: [band],
    variables: { future: { type: 'vector', value: 1 } }
  }
  expect(diagnostics(document)).toContainEqual(
    expect.objectContaining({ path: '/variables/future/type' })
  )
  expect(() => parsePenFile(JSON.stringify(document))).toThrow('/variables/future/type')
})
