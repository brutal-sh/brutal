import { expect, test } from 'bun:test'

import { expectDefined } from '#core-tests/helpers/assert'

import { BUILTIN_IO_FORMATS, IORegistry, preparePenSnapshot } from '@open-pencil/core/io'
import { parsePenDocument } from '@open-pencil/pen'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { colorToHex8 } from '@open-pencil/scene-graph/color'
import { resolvedPaintBindings } from '@open-pencil/scene-graph/variables'

const io = new IORegistry(BUILTIN_IO_FORMATS)
const bytes = (value: object) => new TextEncoder().encode(JSON.stringify(value))
const asBytes = (data: string | Uint8Array) =>
  typeof data === 'string' ? new TextEncoder().encode(data) : data

const consumer = {
  version: '2.22',
  imports: { ui: 'local.lib.pen' },
  variables: { tone: { type: 'color', value: '#aabbcc' } },
  children: [
    { id: 'light', name: 'Light card', type: 'ref', ref: 'ui:card' },
    {
      id: 'dark',
      name: 'Dark card',
      type: 'ref',
      ref: 'ui:card',
      theme: { 'ui:Scheme': 'Dark', 'ui:Spacing': 'Compact' },
      descendants: {
        'ui:title': { content: 'Edited title' },
        'ui:actions': {
          children: [
            {
              id: 'save',
              type: 'ref',
              ref: 'ui:button',
              descendants: { 'ui:label': { content: 'Save' } }
            }
          ]
        }
      }
    },
    {
      id: 'standalone',
      name: 'Standalone',
      type: 'rectangle',
      width: 30,
      height: 30,
      fill: '$tone'
    },
    { id: 'bound', name: 'Bound', type: 'rectangle', width: 30, height: 30, fill: '$ui:tone' }
  ]
}

function library(darkColor = '#303030') {
  return {
    version: '2.22',
    themes: { Scheme: ['Light', 'Dark'], Spacing: ['Roomy', 'Compact'] },
    variables: {
      tone: {
        type: 'color',
        value: [{ value: '#ffffff' }, { value: darkColor, theme: { Scheme: 'Dark' } }]
      },
      surface: { type: 'color', value: '$tone' },
      space: {
        type: 'number',
        value: [{ value: 20 }, { value: 12, theme: { Spacing: 'Compact' } }]
      }
    },
    children: [
      {
        id: 'card',
        type: 'frame',
        width: 160,
        height: 80,
        reusable: true,
        fill: '$surface',
        layout: 'vertical',
        gap: '$space',
        children: [
          {
            id: 'title',
            type: 'text',
            name: 'Title',
            fontSize: 16,
            fill: '#222222',
            content: 'Source title'
          },
          { id: 'actions', name: 'Actions', type: 'frame', height: 32, slot: ['button'] }
        ]
      },
      {
        id: 'button',
        type: 'frame',
        name: 'Button',
        width: 64,
        height: 32,
        reusable: true,
        children: [{ id: 'label', type: 'text', content: 'Button', fontSize: 14, fill: '#111111' }]
      }
    ]
  }
}

const readAsset = (source: ReturnType<typeof library>) => async (path: string) =>
  path === 'local.lib.pen' ? bytes(source) : null

async function open(source = library(), data: Uint8Array = bytes(consumer)) {
  return (await io.readDocument({ name: 'consumer.pen', data, readAsset: readAsset(source) })).graph
}

function expectThemeContent(graph: SceneGraph, dark = '#303030') {
  const page = expectDefined(graph.getPages()[0])
  const children = graph.getChildren(page.id)
  const color = (name: string) => {
    const node = expectDefined(
      children.find((child) => child.name === name),
      name
    )
    const paint = resolvedPaintBindings(graph, node).fills?.[0] ?? node.fills[0]
    return colorToHex8(expectDefined(paint).color)
  }
  expect(color('Light card')).toBe('#FFFFFF')
  expect(color('Dark card')).toBe(dark)
  expect(color('Standalone')).toBe('#AABBCC')
  expect(color('Bound')).toBe('#FFFFFF')
  const card = expectDefined(children.find((child) => child.name === 'Dark card'))
  expect(card.type).toBe('INSTANCE')
  const [title, slot] = graph.getChildren(card.id)
  expect(title?.text).toBe('Edited title')
  const nested = expectDefined(graph.getChildren(expectDefined(slot).id)[0])
  expect(nested.type).toBe('INSTANCE')
  expect(graph.getChildren(nested.id)[0]?.text).toBe('Save')
}

test('keeps linked themes, aliases and bindings through .brut and .pen saves', async () => {
  const graph = await open()
  expectThemeContent(graph)
  const saved = await io.writeDocument('brut', graph, { renderThumbnail: false })
  const { graph: reopened } = await io.readDocument({
    name: 'consumer.brut',
    data: asBytes(saved.data)
  })
  expectThemeContent(reopened)
  const exported = await io.writeDocument('pen', reopened)
  const doc = parsePenDocument(new TextDecoder().decode(asBytes(exported.data)))
  expect(doc.imports).toEqual(consumer.imports)
  expect(doc.variables).toEqual({ tone: { type: 'color', value: '#AABBCC' } })
  expect(doc.themes).toEqual({})
  expect(doc.children[1].theme).toEqual({ 'ui:Scheme': 'Dark', 'ui:Spacing': 'Compact' })
  const updated = await open(library('#404040'), asBytes(exported.data))
  expectThemeContent(updated, '#404040')
})

test('snapshot includes the themed source and reopens with the original bindings', async () => {
  const graph = await open()
  const snapshot = await preparePenSnapshot(graph, new Map(), readAsset(library()))
  expect(snapshot.missingDependencies).toEqual([])
  const { graph: reopened } = await io.readDocument({
    name: 'snapshot.pen',
    data: asBytes(snapshot.data),
    readAsset: async (path) => {
      const asset = snapshot.assets?.find((item) => item.path === path)
      return asset ? asBytes(asset.content) : null
    }
  })
  expectThemeContent(reopened)
})

test('guards local edits that would otherwise disappear from linked variables on export', async () => {
  const graph = await open()
  const token = expectDefined(
    [...graph.variables.values()].find((variable) => variable.name === 'ui:space')
  )
  const mode = expectDefined(Object.keys(token.valuesByMode)[0])
  token.valuesByMode[mode] = 40
  await expect(io.writeDocument('pen', graph)).rejects.toThrow(
    'linked library variable changed locally'
  )
})

test('selecting a theme from one library keeps the other library’s default', async () => {
  const design = {
    ...consumer,
    imports: { ...consumer.imports, alternate: 'alternate.lib.pen' },
    children: [
      {
        id: 'container',
        type: 'frame',
        width: 300,
        height: 150,
        theme: { 'ui:Scheme': 'Dark' },
        children: [
          { id: 'first', type: 'ref', ref: 'ui:card' },
          { id: 'second', type: 'ref', ref: 'alternate:card' }
        ]
      }
    ]
  }
  const { graph } = await io.readDocument({
    name: 'consumer.pen',
    data: bytes(design),
    readAsset: async (path) => {
      if (path === 'alternate.lib.pen') return bytes(library('#606060'))
      return readAsset(library())(path)
    }
  })
  const color = (id: string) => {
    const node = expectDefined(graph.getNode(id))
    return colorToHex8(expectDefined(resolvedPaintBindings(graph, node).fills?.[0]).color)
  }
  expect(color('first')).toBe('#303030')
  expect(color('second')).toBe('#FFFFFF')
  const libraryModes = [...graph.variableCollections.values()]
    .filter((collection) => collection.name.includes(':'))
    .map((collection) => collection.modes.length)
  expect(libraryModes).toEqual([4, 4])
})
