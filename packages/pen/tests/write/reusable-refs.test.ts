import { expect, test } from 'bun:test'

import { parsePenFile, writePenDocument, writePenFile } from '@open-pencil/pen'
import { recordInstanceOverride } from '@open-pencil/scene-graph/instances'

import { parseDocument } from '../helpers/document'

test('retains immediate variant links, local overrides and inherited edits across two saves', () => {
  let graph = parseDocument([
    { id: 'use', type: 'ref', ref: 'derived2', descendants: { label: { content: 'Final' } } },
    { id: 'derived2', type: 'ref', ref: 'derived', reusable: true, name: 'Secondary' },
    {
      id: 'derived',
      type: 'ref',
      ref: 'base',
      reusable: true,
      width: 80,
      descendants: { label: { content: 'Derived' } }
    },
    {
      id: 'base',
      type: 'frame',
      reusable: true,
      layout: 'none',
      width: 100,
      height: 50,
      children: [
        {
          id: 'label',
          type: 'text',
          content: 'Original',
          width: 40,
          height: 20,
          textGrowth: 'fixed-width-height'
        }
      ]
    }
  ])
  function propagate() {
    graph.syncInstances('base')
  }
  const text = (id: string) => graph.getChildren(id)[0]
  for (let pass = 0; pass < 2; pass++) {
    expect(graph.getNode('derived')?.componentId).toBe('base')
    expect(graph.getNode('derived2')?.componentId).toBe('derived')
    expect(graph.getNode('use')?.componentId).toBe('derived2')
    expect(text('derived2').text).toBe('Derived')
    expect(text('use').text).toBe('Final')
    graph.updateNode('base', { height: 67 + pass })
    propagate()
    expect(graph.getNode('use')?.height).toBe(67 + pass)
    expect(graph.getNode('use')?.width).toBe(80)
    graph.updateNode(text('derived').id, { fontSize: 21 + pass })
    recordInstanceOverride(graph, text('derived').id, ['fontSize'])
    propagate()
    expect(text('use').fontSize).toBe(21 + pass)
    const output = writePenDocument(graph)
    expect(output.children[0]).toMatchObject({
      type: 'ref',
      ref: 'derived2',
      descendants: { label: { content: 'Final' } }
    })
    expect(output.children[1]).toMatchObject({ type: 'ref', ref: 'derived', reusable: true })
    expect(output.children[2]).toMatchObject({
      type: 'ref',
      ref: 'base',
      reusable: true,
      descendants: { label: { content: 'Derived' } }
    })
    graph = parsePenFile(writePenFile(graph))
  }
})

test('refuses unresolved and cyclic reusable definitions', () => {
  expect(() => parseDocument([{ type: 'ref', id: 'a', ref: 'absent', reusable: true }])).toThrow(
    'acyclic chain'
  )
  expect(() =>
    parseDocument([
      { type: 'ref', id: 'a', ref: 'b', reusable: true },
      { type: 'ref', id: 'b', ref: 'a', reusable: true }
    ])
  ).toThrow('acyclic chain')
})

test('a reusable root-slot ref owns its replacement and downstream instances follow it', () => {
  const definition = {
    id: 'master',
    type: 'frame' as const,
    reusable: true,
    slot: [],
    children: [{ id: 'default', type: 'rectangle' as const, name: 'Default' }]
  }
  const graph = parseDocument([
    definition,
    {
      id: 'variant',
      type: 'ref',
      reusable: true,
      ref: 'master',
      children: [
        { id: 'local', type: 'rectangle', name: 'Local' },
        { id: 'extra', type: 'ellipse', name: 'Extra' }
      ]
    },
    { id: 'use', type: 'ref', ref: 'variant', descendants: { local: { opacity: 0.3 } } }
  ])
  expect(graph.getChildren('use').map((n) => n.name)).toEqual(['Local', 'Extra'])
  graph.updateNode('extra', { opacity: 0.75 })
  graph.syncInstancesTogether(['master', 'variant'])
  expect(graph.getChildren('use').map((n) => n.opacity)).toEqual([0.3, 0.75])
  const output = writePenDocument(graph)
  expect(output.children[2]).toMatchObject({
    ref: 'variant',
    descendants: { local: { opacity: 0.3 } }
  })
  expect(output.children[2].children).toBeUndefined()
  const reopened = parsePenFile(JSON.stringify(output))
  expect(reopened.getChildren('use').map((n) => n.opacity)).toEqual([0.3, 0.75])
})
