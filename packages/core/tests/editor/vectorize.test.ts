import { expect, test } from 'bun:test'

import { decode } from 'fast-png'

import { createEditor } from '@open-pencil/core'
import { IORegistry, penFormat } from '@open-pencil/core/io'
import { headlessRenderNodes } from '@open-pencil/core/io/formats/raster'
import { svgToVectorPaths } from '@open-pencil/core/vector'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { expectDefined, getNodeOrThrow } from '../helpers/assert'

function vectorizedInset() {
  return expectDefined(
    svgToVectorPaths(
      `<svg viewBox="0 0 100 100"><path d="M25 10 H75 V90 H25 Z" fill="#336699"/></svg>`,
      { width: 200, height: 100 }
    ),
    'vectorized SVG'
  )
}

test('local tracing retains the original layer and reverses its visibility with the frame', () => {
  const editor = createEditor()
  const page = expectDefined(editor.graph.getPages()[0], 'page')
  const source = editor.graph.createNode('RECTANGLE', page.id, { name: 'Logo' })
  const frame = expectDefined(
    editor.replaceNodeWithVectorFrame(source.id, vectorizedInset(), true),
    'frame'
  )
  expect(getNodeOrThrow(editor.graph, source.id).visible).toBe(false)
  editor.undo.undo()
  expect(getNodeOrThrow(editor.graph, source.id).visible).toBe(true)
  expect(editor.graph.getNode(frame)).toBeUndefined()
  editor.undo.redo()
  expect(getNodeOrThrow(editor.graph, source.id).visible).toBe(false)
  expect(getNodeOrThrow(editor.graph, frame).childIds).toHaveLength(1)
})

test('replaces an image node in place and restores it with undo', () => {
  const editor = createEditor()
  const page = expectDefined(editor.graph.getPages()[0], 'page')
  const source = editor.graph.createNode('RECTANGLE', page.id, {
    name: 'Photo',
    x: 40,
    y: 60,
    width: 200,
    height: 100,
    opacity: 0.75,
    cornerRadius: 12,
    effects: [
      {
        type: 'DROP_SHADOW',
        color: { r: 0, g: 0, b: 0, a: 0.3 },
        offset: { x: 0, y: 4 },
        radius: 8,
        spread: 0,
        visible: true,
        blendMode: 'NORMAL'
      }
    ]
  })
  editor.select([source.id])

  const frameId = expectDefined(
    editor.replaceNodeWithVectorFrame(source.id, vectorizedInset()),
    'replacement frame'
  )
  const frame = getNodeOrThrow(editor.graph, frameId)
  expect(frame.type).toBe('FRAME')
  expect(frame).toMatchObject({
    x: 90,
    y: 70,
    width: 100,
    height: 80,
    opacity: 0.75,
    cornerRadius: 12,
    clipsContent: true
  })
  expect(frame.effects).toHaveLength(1)
  expect(frame.childIds).toHaveLength(1)
  expect(editor.graph.getNode(source.id)).toBeUndefined()

  editor.undo.undo()
  expect(getNodeOrThrow(editor.graph, source.id).type).toBe('RECTANGLE')
  expect(editor.graph.getNode(frameId)).toBeUndefined()
  expect([...editor.state.selectedIds]).toEqual([source.id])

  editor.undo.redo()
  expect(getNodeOrThrow(editor.graph, frameId).type).toBe('FRAME')
  expect(editor.graph.getNode(source.id)).toBeUndefined()
})

test('leaves out paths the SVG hides', () => {
  const editor = createEditor()
  const page = expectDefined(editor.graph.getPages()[0], 'page')
  const source = editor.graph.createNode('RECTANGLE', page.id, { width: 100, height: 100 })
  const vectorized = expectDefined(
    svgToVectorPaths(
      `<svg viewBox="0 0 100 100">
        <path d="M0 0 H100 V100 H0 Z" visibility="hidden"/>
        <path d="M25 25 H75 V75 H25 Z" fill="#336699"/>
      </svg>`,
      { width: 100, height: 100 }
    ),
    'vectorized SVG'
  )

  const frameId = expectDefined(
    editor.replaceNodeWithVectorFrame(source.id, vectorized),
    'replacement frame'
  )
  const frame = getNodeOrThrow(editor.graph, frameId)
  expect(frame).toMatchObject({ x: 25, y: 25, width: 50, height: 50 })
  expect(frame.childIds).toHaveLength(1)
})

test('preserves the coordinate box and rotation of rotated images', () => {
  const editor = createEditor()
  const page = expectDefined(editor.graph.getPages()[0], 'page')
  const source = editor.graph.createNode('RECTANGLE', page.id, {
    x: 40,
    y: 60,
    width: 200,
    height: 100,
    rotation: 30
  })

  const frameId = expectDefined(
    editor.replaceNodeWithVectorFrame(source.id, vectorizedInset()),
    'replacement frame'
  )
  expect(getNodeOrThrow(editor.graph, frameId)).toMatchObject({
    x: 40,
    y: 60,
    width: 200,
    height: 100,
    rotation: 30
  })
})

async function shadowMarginAlphas(graph: SceneGraph) {
  const page = graph.getPages()[0]
  const png = expectDefined(
    await headlessRenderNodes(graph, page.id, ['host'], { trimTransparent: false })
  )
  const pixels = decode(png)
  return [16, 29, 42, 116, 131, 146].map((x) => pixels.data[(40 * pixels.width + x) * 4 + 3])
}

function shadowDocument() {
  const transparentPNG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII='
  const source = {
    type: 'rectangle',
    id: 'source',
    width: 100,
    height: 50,
    x: 30,
    y: 20,
    fill: { type: 'image', mode: 'stretch', url: transparentPNG },
    effect: {
      type: 'shadow',
      shadowType: 'outer',
      color: '#00000066',
      blur: 4,
      offset: { x: 1, y: 1 }
    }
  }
  const host = {
    type: 'frame',
    id: 'host',
    width: 200,
    height: 100,
    layout: 'none',
    children: [source]
  }
  return JSON.stringify({ version: '2.25', children: [host] })
}

test('preserves the original image shadow in transparent margins after saving and reopening a trace', async () => {
  const io = new IORegistry([penFormat])
  const read = async (json: string) =>
    (await io.readDocument({ name: 'shadow.pen', data: new TextEncoder().encode(json) })).graph
  const graph = await read(shadowDocument())
  const original = await shadowMarginAlphas(graph)
  expect(original[2]).toBe(0)
  expect(original[4]).toBeGreaterThan(0)
  const trace = expectDefined(
    svgToVectorPaths('<svg viewBox="0 0 100 50"><path fill="#f00" d="M40 20h20v10H40z"/></svg>', {
      width: 100,
      height: 50
    })
  )
  const frameId = expectDefined(
    createEditor({ graph }).replaceNodeWithVectorFrame('source', trace, true)
  )
  expect(getNodeOrThrow(graph, frameId)).toMatchObject({
    x: 30,
    y: 20,
    width: 100,
    height: 50,
    fills: [{ type: 'IMAGE' }]
  })
  expect(await shadowMarginAlphas(graph)).toEqual(original)
  const saved = await io.writeDocument('pen', graph)
  if (typeof saved.data !== 'string') throw new Error('Expected .pen text')
  expect(await shadowMarginAlphas(await read(saved.data))).toEqual(original)
})
