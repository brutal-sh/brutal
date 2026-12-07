import { expect, test } from 'bun:test'

import { fromUint8Array } from 'js-base64'

import { type Fill, SceneGraph } from '@open-pencil/scene-graph'
import { noteBody, noteOfNode } from '@open-pencil/scene-graph/generated'
import { withIcon } from '@open-pencil/scene-graph/icons'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import { recordInstanceOverride, syncInstance } from '@open-pencil/scene-graph/instances'
import { ownsSlotContent } from '@open-pencil/scene-graph/slots'

import { CANVAS_BG_COLOR } from '#core/constants'
import { hasStoredBackground, setPageBackgrounds } from '#core/figma-api/page-backgrounds'
import { BUILTIN_IO_FORMATS } from '#core/io/formats'
import { exportFigFile } from '#core/io/formats/fig'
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

test('keeps derived component links through an ordinary native save', async () => {
  const { graph } = await readBrut(
    JSON.stringify({
      version: '2.21',
      children: [
        { id: 'master', type: 'frame', reusable: true, width: 100, height: 50 },
        { id: 'derived', type: 'ref', ref: 'master', reusable: true, width: 80 },
        { id: 'occurrence', type: 'ref', ref: 'derived' }
      ]
    })
  )
  await expect(io.writeDocument('fig', graph)).rejects.toThrow(
    'is a reusable component derived from another component'
  )
  const { graph: reopened } = await readBrut(await saveBrut(graph))
  expect(reopened.getNode('derived')?.componentId).toBe('master')
  expect(reopened.getNode('occurrence')?.componentId).toBe('derived')
  reopened.updateNode('master', { height: 72 })
  reopened.syncInstances('master')
  expect(reopened.getNode('occurrence')).toMatchObject({ width: 80, height: 72 })
})

test('preserves editable legacy prompt text and inert model metadata in a Pen-backed native save', async () => {
  const { graph } = await readBrut(
    JSON.stringify({
      version: '2.6',
      children: [
        { id: 'master', type: 'frame', reusable: true, width: 100, height: 50 },
        { id: 'derived', type: 'ref', ref: 'master', reusable: true, width: 80 },
        {
          id: 'prompt',
          type: 'prompt',
          x: 37,
          y: 53,
          width: 400,
          height: 219,
          content: 'Make a dashboard.',
          model: 'older-model'
        }
      ]
    })
  )
  const note = graph.getNode('prompt')
  if (!note) throw new Error('Missing prompt Note')
  const body = noteBody(graph, note)
  if (!body) throw new Error('Missing editable Note body')
  expect(body.text).toBe('Make a dashboard.')
  graph.updateNode(body.id, { text: 'Edited prompt' })
  await expect(io.writeDocument('pen', graph)).rejects.toThrow('legacy prompt model')
  const { graph: reopened } = await readBrut(await saveBrut(graph))
  const reopenedNote = reopened.getNode('prompt')
  if (!reopenedNote) throw new Error('Missing reopened Note')
  expect(reopenedNote).toMatchObject({ x: 37, y: 53 })
  expect(noteOfNode(reopenedNote)).toEqual({
    width: 400,
    height: 219,
    legacyPromptModel: 'older-model'
  })
  expect(noteBody(reopened, reopenedNote)?.text).toBe('Edited prompt')
  expect(reopened.getNode('derived')?.componentId).toBe('master')
})

test('saves an editable native graph when interchange cannot represent a linked component', async () => {
  const { graph } = await readBrut(
    JSON.stringify({
      version: '2.21',
      children: [
        { id: 'master', type: 'frame', reusable: true, width: 100, height: 50 },
        { id: 'derived', type: 'ref', ref: 'master', reusable: true, width: 80 },
        { id: 'occurrence', type: 'ref', ref: 'derived' }
      ]
    })
  )
  const master = graph.getNode('master')
  if (!master) throw new Error('Missing source component')
  graph.updateNode(master.id, { horizontalConstraint: 'SCALE' })
  await expect(io.writeDocument('pen', graph)).rejects.toThrow('horizontalConstraint')
  const { graph: reopened } = await readBrut(await saveBrut(graph))
  expect(reopened.getNode('master')?.horizontalConstraint).toBe('SCALE')
  expect(reopened.getNode('derived')?.componentId).toBe('master')
  expect(reopened.getNode('occurrence')?.componentId).toBe('derived')
  reopened.updateNode('master', { height: 91 })
  reopened.syncInstances('master')
  expect(reopened.getNode('occurrence')?.height).toBe(91)
})

test('refuses an unknown native version and an invalid archive payload', async () => {
  await expect(readBrut('{"format":"brutal","version":999,"archive":"YQ=="}')).rejects.toThrow(
    'Unsupported Brutal document version.'
  )
  await expect(readBrut('{"format":"brutal","version":2,"scene":{}}')).rejects.toThrow(
    'Invalid Brutal document scene.'
  )
  await expect(readBrut('{"format":"brutal","version":1,"archive":"%"}')).rejects.toThrow(
    'Invalid Brutal document archive.'
  )
})

test('keeps exact font weights on text layers and character ranges through native saves', async () => {
  const graph = new SceneGraph()
  graph.createNode('TEXT', graph.getPages()[0].id, {
    name: 'Headline',
    text: 'Shape the work.',
    fontFamily: 'Inter',
    fontWeight: 430,
    styleRuns: [
      { start: 0, length: 5, style: { fontWeight: 445 } },
      { start: 6, length: 3, style: { fontWeight: 575, italic: true } }
    ]
  })

  const saved = await io.writeDocument('brut', graph)
  if (typeof saved.data !== 'string') throw new Error('Expected a native JSON document')
  const { graph: reopened } = await readBrut(saved.data)
  const [text] = reopened.getChildren(reopened.getPages()[0].id)
  expect(text.fontWeight).toBe(430)
  expect(text.styleRuns).toMatchObject([
    { start: 0, length: 5, style: { fontWeight: 445 } },
    { start: 6, length: 3, style: { fontWeight: 575, italic: true } }
  ])

  reopened.updateNode(text.id, {
    fontWeight: 400,
    styleRuns: [{ start: 6, length: 3, style: { fontWeight: 700, italic: true } }]
  })
  const resaved = await io.writeDocument('brut', reopened)
  if (typeof resaved.data !== 'string') throw new Error('Expected a native JSON document')
  const { graph: reopenedAgain } = await readBrut(resaved.data)
  expect(reopenedAgain.getChildren(reopenedAgain.getPages()[0].id)[0]).toMatchObject({
    fontWeight: 400,
    styleRuns: [{ start: 6, length: 3, style: { fontWeight: 700, italic: true } }]
  })
})

function cachedImage(graph: SceneGraph, marker: number): Fill & { imageHash: string } {
  const bytes = new Uint8Array([marker])
  const imageHash = computeImageHash(bytes)
  graph.images.set(imageHash, bytes)
  return { type: 'IMAGE', imageHash, color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }
}

async function saveBrut(graph: SceneGraph): Promise<string> {
  const saved = await io.writeDocument('brut', graph)
  if (typeof saved.data !== 'string') throw new Error('Expected a native JSON document')
  return saved.data
}

test('preserves a root slot, nested edits, and separate color overrides across native saves', async () => {
  const { graph } = await readBrut(
    JSON.stringify({
      version: '2.26',
      variables: { accent: { type: 'color', value: '#4094D0' } },
      children: [
        {
          type: 'page',
          id: 'page',
          children: [
            { type: 'frame', reusable: true, id: 'table', slot: ['cell', 'unavailable'] },
            {
              type: 'frame',
              reusable: true,
              id: 'cell',
              fill: '$accent',
              children: [{ type: 'text', id: 'label', content: 'Original' }]
            },
            {
              type: 'ref',
              id: 'rows',
              ref: 'table',
              children: [
                {
                  type: 'ref',
                  id: 'custom-cell',
                  ref: 'cell',
                  fill: [],
                  stroke: '$accent',
                  strokeWidth: 1
                }
              ]
            },
            { type: 'ref', id: 'empty', ref: 'table', children: [] }
          ]
        }
      ]
    })
  )
  const [label] = graph.getChildren('custom-cell')
  graph.updateNode(label.id, { text: 'Edited cell' })
  recordInstanceOverride(graph, label.id, ['text'])
  syncInstance(graph, 'custom-cell')

  const { graph: reopened } = await readBrut(await saveBrut(graph))
  const root = reopened.getNode('rows')
  if (!root) throw new Error('Missing root slot instance')
  expect(ownsSlotContent(reopened, root)).toBe(true)
  expect(reopened.getNode('table')?.componentPropertyDefinitions[0].preferredValues).toEqual([
    'cell',
    'unavailable'
  ])
  expect(reopened.getChildren(root.id).map((child) => child.id)).toEqual(['custom-cell'])
  const cell = reopened.getNode('custom-cell')
  const accent = reopened.getNode('cell')?.boundVariables['fills/0/color']
  if (!accent) throw new Error('Missing component fill binding')
  expect(cell?.componentId).toBe('cell')
  expect(cell?.boundVariables).toEqual({ 'strokes/0/color': accent })
  expect(reopened.getChildren('custom-cell')[0]?.text).toBe('Edited cell')
  expect(reopened.getChildren('empty')).toEqual([])
  await expect(exportFigFile(reopened)).rejects.toThrow('defines a slot at its root')
})

test('restores inherited backgrounds from older saves without losing authored page paint', async () => {
  const graph = new SceneGraph()
  const explicit = graph.addPage('Fixed light color')
  setPageBackgrounds(graph, explicit, [
    { type: 'SOLID', color: CANVAS_BG_COLOR, opacity: 1, visible: true }
  ])
  const legacyColor = graph.addPage('Imported FIG color')
  const navy = { r: 0.125, g: 0.25, b: 0.375, a: 1 }
  legacyColor.source.fig.rawNodeFields.backgroundColor = navy

  const archive = await exportFigFile(graph)
  const legacy = JSON.stringify({ format: 'brutal', version: 1, archive: fromUint8Array(archive) })
  const { graph: opened } = await readBrut(legacy)
  const { graph: reopened } = await readBrut(await saveBrut(opened))
  for (const candidate of [opened, reopened]) {
    const [inherited, authored, imported] = candidate.getPages()
    expect(hasStoredBackground(inherited)).toBe(false)
    expect(authored.source.fig.rawNodeFields.backgroundPaints).toHaveLength(1)
    expect(imported.source.fig.rawNodeFields.backgroundColor).toEqual(navy)
  }
})

test('leaves a removed image in the live cache but omits it from a native save', async () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const removed = cachedImage(graph, 1)
  const capture = graph.createNode('RECTANGLE', page.id, { fills: [removed] })
  graph.deleteNode(capture.id)
  const kept = cachedImage(graph, 2)
  graph.createNode('RECTANGLE', page.id, { fills: [kept] })

  const saved = await saveBrut(graph)
  expect(graph.images.has(removed.imageHash)).toBe(true)
  const { graph: reopened } = await readBrut(saved)
  expect([...reopened.images.keys()]).toEqual([kept.imageHash])
})

test('removes unused legacy archive media without touching other pages or logical icon fills', async () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const secondPage = graph.addPage('Second page')
  const unused = cachedImage(graph, 3)
  const iconFill = cachedImage(graph, 4)
  const laterPageFill = cachedImage(graph, 5)
  const icon = graph.createNode('FRAME', page.id, { name: 'Icon', fills: [iconFill] })
  graph.updateNode(icon.id, {
    pluginData: withIcon(icon, { name: 'lucide:heart', paintSource: 'frame' })
  })
  graph.createNode('RECTANGLE', secondPage.id, { fills: [laterPageFill] })

  const archive = await exportFigFile(graph)
  const prior = JSON.stringify({ format: 'brutal', version: 1, archive: fromUint8Array(archive) })
  const { graph: legacy } = await readBrut(prior)
  expect(legacy.images.has(unused.imageHash)).toBe(true)

  const { graph: reopened } = await readBrut(await saveBrut(legacy))
  expect([...reopened.images.keys()].sort()).toEqual(
    [iconFill.imageHash, laterPageFill.imageHash].sort()
  )
  expect(legacy.images.has(unused.imageHash)).toBe(true)
  expect(reopened.getChildren(reopened.getPages()[0].id)[0].fills).toEqual([iconFill])
})
