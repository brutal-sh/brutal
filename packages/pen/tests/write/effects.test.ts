import { expect, test } from 'bun:test'

import { parsePenFile, writePenDocument, writePenFile } from '@open-pencil/pen'

import { parseDocument } from '../helpers/document'

for (const [type, shadowType] of [
  ['shadow', 'outer'],
  ['shadow', 'inner'],
  ['blur', undefined],
  ['background_blur', undefined]
] as const) {
  test(`roundtrips ${type}/${shadowType ?? ''} blending without losing effect settings`, () => {
    for (const blendMode of ['multiply', 'screen', 'linearBurn', 'linearDodge']) {
      const graph = parseDocument([
        {
          id: 'r',
          type: 'rectangle',
          effect: {
            type,
            shadowType,
            color: '#33669940',
            offset: { x: 2, y: 4 },
            blur: 16,
            radius: 16,
            enabled: false,
            blendMode
          }
        }
      ])
      const before = graph.getNode('r')?.effects
      const document = writePenDocument(graph)
      expect(document.children?.[0].effect).toMatchObject([{ blendMode }])
      expect(parsePenFile(writePenFile(graph)).getNode('r')?.effects).toEqual(before)
    }
  })
}

test('unsupported pass-through effect blending still refuses a lossy save', () => {
  const graph = parseDocument([{ id: 'r', type: 'rectangle', effect: { type: 'shadow', blur: 4 } }])
  const node = graph.getNode('r')
  if (!node) throw new Error('Missing effect layer')
  graph.updateNode('r', {
    effects: node.effects.map((effect) => ({ ...effect, blendMode: 'PASS_THROUGH' }))
  })
  expect(() => writePenDocument(graph)).toThrow('Effect blend mode PASS_THROUGH is not supported')
})

test('preserves an editable group and its layer blur in .pen', () => {
  const graph = parseDocument([
    {
      id: 'group',
      type: 'group',
      x: 80,
      y: 80,
      effect: { type: 'blur', radius: 12 },
      children: [
        { id: 'left', type: 'rectangle', x: 0, width: 60, height: 64, fill: '#2563EB' },
        { id: 'right', type: 'rectangle', x: 72, width: 60, height: 64, fill: '#DC2626' }
      ]
    }
  ])
  expect(writePenDocument(graph).children?.[0]).toMatchObject({
    type: 'group',
    effect: [{ type: 'blur', radius: 12, enabled: true }],
    children: [
      { id: 'left', x: 0 },
      { id: 'right', x: 72 }
    ]
  })

  const reopened = parsePenFile(writePenFile(graph))
  expect(reopened.getNode('group')).toMatchObject({
    type: 'GROUP',
    childIds: ['left', 'right'],
    effects: [{ type: 'LAYER_BLUR', radius: 12, visible: true }]
  })
  expect(reopened.getNode('left')?.fills).toEqual(graph.getNode('left')?.fills)
  expect(reopened.getNode('right')?.fills).toEqual(graph.getNode('right')?.fills)

  graph.updateNode('group', { clipsContent: true })
  expect(() => writePenDocument(graph)).toThrow('Groups with their own paint, clipping or layout')
})
