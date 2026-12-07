import { describe, expect, test } from 'bun:test'

import { gradientHandles, moveGradientHandle } from '@open-pencil/core/geometry'
import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'
import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { parsePenDocument } from '@open-pencil/pen'
import { SceneGraph } from '@open-pencil/scene-graph'
import { isExportFormatId } from '@open-pencil/scene-graph/export-format'

import { createEditor } from '#core/editor/create'

const io = new IORegistry(BUILTIN_IO_FORMATS)

function bytes(data: string | Uint8Array) {
  return typeof data === 'string' ? new TextEncoder().encode(data) : data
}

describe('.pen shared I/O export', () => {
  test('detaching an outer reference keeps nested components live and saves owned layers', async () => {
    const source = {
      version: '2.22',
      children: [
        {
          type: 'frame',
          id: 'badge',
          reusable: true,
          name: 'Badge',
          width: 84,
          height: 34,
          children: [{ type: 'rectangle', id: 'stamp', name: 'Stamp', width: 12, height: 12 }]
        },
        {
          type: 'frame',
          id: 'shell',
          reusable: true,
          name: 'Shell',
          width: 180,
          height: 96,
          children: [
            {
              type: 'ref',
              id: 'template',
              ref: 'badge',
              name: 'Nested Badge',
              x: 15,
              y: 18,
              descendants: { stamp: { height: 15 } }
            },
            { type: 'rectangle', id: 'marker', width: 125, height: 8 }
          ]
        },
        { type: 'ref', id: 'copy', ref: 'shell' }
      ]
    }
    const { graph } = await io.readDocument({
      name: 'input.pen',
      data: bytes(JSON.stringify(source))
    })
    const editor = createEditor({ graph })
    try {
      const nested = graph.getChildren('copy').find((node) => node.type === 'INSTANCE')
      if (!nested) throw new Error('Missing nested reference')
      const stampId = graph.getChildren(nested.id)[0]?.id
      editor.select(['copy'])
      editor.detachInstance()
      expect(graph.getNode('copy')?.type).toBe('FRAME')
      editor.undo.undo()
      expect(graph.getNode('copy')?.type).toBe('INSTANCE')
      editor.undo.redo()
      graph.updateNode('badge', { width: 118 })
      graph.syncInstances('badge')
      expect(graph.getNode(nested.id)).toMatchObject({ type: 'INSTANCE', width: 118 })
      expect(graph.getChildren(nested.id)[0]).toMatchObject({ id: stampId, height: 15 })

      const saved = await io.writeDocument('pen', graph)
      const reopened = await io.readDocument({ name: 'result.pen', data: bytes(saved.data) })
      const reopenedNested = reopened.graph
        .getChildren('copy')
        .find((node) => node.type === 'INSTANCE')
      if (!reopenedNested) throw new Error('The saved copy lost its nested reference')
      expect(reopenedNested).toMatchObject({ componentId: 'badge', width: 118 })
      expect(reopened.graph.getChildren(reopenedNested.id)[0]?.height).toBe(15)
    } finally {
      editor.dispose()
    }
  })

  test('keeps an authored absolute child pinned after saving a freeform frame', async () => {
    const source = {
      version: '2.21',
      children: [
        {
          id: 'frame',
          type: 'frame',
          layout: 'none',
          width: 300,
          height: 100,
          children: [
            { id: 'flow', type: 'rectangle', x: 45, y: 30, width: 30, height: 20 },
            {
              id: 'pinned',
              type: 'rectangle',
              layoutPosition: 'absolute',
              x: 200,
              y: 50,
              width: 30,
              height: 20
            }
          ]
        }
      ]
    }
    const { graph } = await io.readDocument({
      name: 'input.pen',
      data: bytes(JSON.stringify(source))
    })
    const saved = await io.writeDocument('pen', graph)
    const reopened = await io.readDocument({ name: 'result.pen', data: bytes(saved.data) })
    const editor = createEditor({ graph: reopened.graph })
    try {
      expect(editor.graph.getNode('pinned')).toMatchObject({ x: 200, y: 50 })
      editor.setLayoutMode('frame', 'HORIZONTAL', true)
      expect(editor.graph.getNode('flow')).toMatchObject({ x: 0, y: 0 })
      expect(editor.graph.getNode('pinned')).toMatchObject({ x: 200, y: 50 })
      editor.undo.undo()
      expect(editor.graph.getNode('flow')).toMatchObject({ x: 45, y: 30 })
    } finally {
      editor.dispose()
    }
  })

  test('is discoverable for write and every export scope, including export settings', () => {
    expect(io.listWritableFormats().some((format) => format.id === 'pen')).toBe(true)
    for (const scope of ['document', 'page', 'selection', 'node'] as const) {
      expect(io.listExportFormats(scope).some((format) => format.id === 'pen')).toBe(true)
    }
    expect(isExportFormatId('pen')).toBe(true)
  })

  test('read, edit, export and reopen retains stack layout and editable text/shape', async () => {
    const source = {
      version: '2.21',
      children: [
        {
          id: 'frame',
          type: 'frame',
          layout: 'horizontal',
          width: 400,
          height: 100,
          padding: 12,
          gap: 8,
          children: [
            {
              id: 'shape',
              type: 'rectangle',
              width: 70,
              height: 'fill_container',
              fill: '#FF1122'
            },
            {
              id: 'text',
              type: 'text',
              content: 'Before',
              fontSize: 18,
              width: 150,
              height: 30,
              textGrowth: 'fixed-width-height'
            }
          ]
        }
      ]
    }
    const { graph } = await io.readDocument({
      name: 'input.pen',
      data: bytes(JSON.stringify(source))
    })
    graph.updateNode('text', { text: 'Edited' })
    graph.updateNode('shape', { cornerRadius: 8 })
    const result = await io.exportContent('pen', { graph, target: { scope: 'document' } })
    expect(result).toMatchObject({
      extension: 'pen',
      mimeType: 'application/json',
      encoding: 'utf8'
    })
    const reopened = await io.readDocument({ name: 'result.pen', data: bytes(result.data) })
    expect(reopened.graph.getNode('frame')).toMatchObject({
      layoutMode: 'HORIZONTAL',
      itemSpacing: 8,
      paddingTop: 12
    })
    expect(reopened.graph.getNode('shape')).toMatchObject({ cornerRadius: 8, height: 76 })
    expect(reopened.graph.getNode('text')?.text).toBe('Edited')
    expect(reopened.graph.getNode('text')?.x).toBe(graph.getNode('text')?.x)
  })

  test.each([
    ['angular', 'GRADIENT_ANGULAR', 'radius-x'],
    ['angular', 'GRADIENT_ANGULAR', 'radius-y'],
    ['radial', 'GRADIENT_RADIAL', 'radius-x'],
    ['radial', 'GRADIENT_RADIAL', 'radius-y']
  ] as const)(
    'round-trips %s gradient (%s) after moving its %s handle',
    async (gradientType, type, handle) => {
      const source = {
        version: '2.21',
        children: [
          {
            id: 'gradient',
            type: 'rectangle',
            width: 205,
            height: 148,
            fill: {
              type: 'gradient',
              gradientType,
              center: { x: 0.5, y: 0.5 },
              size: { width: 0.8, height: 1 },
              rotation: 17,
              colors: [
                { position: 0, color: '#FF0000' },
                { position: 1, color: '#0000FF' }
              ]
            }
          }
        ]
      }
      const { graph } = await io.readDocument({
        name: 'input.pen',
        data: bytes(JSON.stringify(source))
      })
      const node = graph.getNode('gradient')
      const fill = node?.fills[0]
      if (!node || !fill?.gradientTransform) throw new Error('Expected a gradient fill')

      const target = handle === 'radius-x' ? { x: 161, y: 29 } : { x: 159, y: 114 }
      const moved = moveGradientHandle(
        type,
        fill.gradientTransform,
        node.width,
        node.height,
        handle,
        target
      )
      expect(moved).not.toEqual(fill.gradientTransform)
      graph.updateNode(node.id, { fills: [{ ...fill, gradientTransform: moved }] })

      const saved = await io.exportContent('pen', { graph, target: { scope: 'document' } })
      const reopened = await io.readDocument({ name: 'result.pen', data: bytes(saved.data) })
      const reopenedFill = reopened.graph.getNode(node.id)?.fills[0]
      if (!reopenedFill?.gradientTransform) throw new Error('Expected the edited gradient fill')
      expect(reopenedFill.type).toBe(type)
      expect(reopenedFill.gradientStops).toEqual(fill.gradientStops)
      const handles = gradientHandles(type, reopenedFill.gradientTransform, node.width, node.height)
      const editedHandle = handle === 'radius-x' ? handles.end : handles.radiusY
      expect(editedHandle?.x).toBeCloseTo(target.x, 5)
      expect(editedHandle?.y).toBeCloseTo(target.y, 5)
      for (const key of Object.keys(moved) as (keyof typeof moved)[]) {
        expect(reopenedFill.gradientTransform[key]).toBeCloseTo(moved[key], 6)
      }
    }
  )

  test('saves editable Pen text after restoring a FIG recovery snapshot', async () => {
    const original = new SceneGraph()
    original.createNode('TEXT', original.getPages()[0].id, {
      text: 'Office layout',
      width: 120,
      height: 24
    })
    const backup = await exportFigFile(original)
    const { graph } = await io.readDocument({ name: 'recovery.fig', data: backup })
    const [text] = graph.getChildren(graph.getPages()[0].id)
    expect(text.fontFeatures).toEqual([
      { tag: 'LIGA', enabled: true },
      { tag: 'CALT', enabled: true }
    ])

    const saved = await io.writeDocument('pen', graph)
    const { graph: reopened } = await io.readDocument({
      name: 'recovered.pen',
      data: bytes(saved.data)
    })
    expect(reopened.getChildren(reopened.getPages()[0].id)[0]?.text).toBe('Office layout')

    graph.updateNode(text.id, { fontFeatures: [{ tag: 'LIGA', enabled: false }] })
    await expect(io.writeDocument('pen', graph)).rejects.toThrow('/fontFeatures')
    graph.updateNode(text.id, { fontFeatures: [{ tag: 'DLIG', enabled: true }] })
    await expect(io.writeDocument('pen', graph)).rejects.toThrow('/fontFeatures')
  })

  test('multi-page document writes ordered Pen 2.26 pages and can export one page', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const shape = graph.createNode('RECTANGLE', page.id)
    const second = graph.addPage('Second')
    const saved = await io.writeDocument('pen', graph)
    if (typeof saved.data !== 'string') throw new Error('Expected JSON text')
    const doc = parsePenDocument(saved.data)
    expect(doc.version).toBe('2.26')
    expect(doc.children.map(({ id, name }) => [id, name])).toEqual([
      [page.id, page.name],
      [second.id, second.name]
    ])
    const { graph: reopened } = await io.readDocument({
      name: 'pages.pen',
      data: bytes(saved.data)
    })
    expect(reopened.getChildren(page.id).map((child) => child.id)).toEqual([shape.id])
    expect(reopened.getChildren(second.id)).toEqual([])
    const result = await io.exportContent('pen', {
      graph,
      target: { scope: 'page', pageId: page.id }
    })
    expect(typeof result.data).toBe('string')
    if (typeof result.data === 'string')
      expect(parsePenDocument(result.data).children).toHaveLength(1)
  })

  test('selection reuses ancestor context without exporting unselected siblings', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const frame = graph.createNode('FRAME', page.id)
    const shape = graph.createNode('RECTANGLE', frame.id)
    graph.createNode('ELLIPSE', frame.id)
    const before = [...graph.getAllNodes()].map((node) => structuredClone(node))
    const result = await io.exportContent('pen', {
      graph,
      target: { scope: 'node', nodeId: shape.id }
    })
    if (typeof result.data !== 'string') throw new Error('Expected JSON text')
    const doc = parsePenDocument(result.data)
    expect(doc.children[0].id).toBe(frame.id)
    expect(doc.children[0].children?.map((node) => node.id)).toEqual([shape.id])
    expect([...graph.getAllNodes()]).toEqual(before)
  })
})

describe('.pen embedded image roundtrip', () => {
  const url =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADElEQVR4nGP8zwACAAYIAQFazwZIAAAAAElFTkSuQmCC'
  test.each(['cover', 'contain', 'stretch'])(
    'keeps %s image bytes and placement without an asset host',
    async (mode) => {
      const source = {
        version: '2.21',
        children: [
          {
            id: 'r',
            type: 'rectangle',
            width: 70,
            height: 30,
            fill: {
              type: 'image',
              url,
              mode,
              opacity: 0.75,
              ...(mode === 'stretch' ? { transform: [2, 0, 0, 2, -0.2, -0.3] } : {})
            }
          }
        ]
      }
      const { graph } = await io.readDocument({
        name: 'image.pen',
        data: bytes(JSON.stringify(source))
      })
      const result = await io.writeDocument('pen', graph)
      const { graph: reopened } = await io.readDocument({
        name: 'image-output.pen',
        data: bytes(result.data)
      })
      expect(reopened.images).toEqual(graph.images)
      expect(reopened.getNode('r')?.fills).toEqual(graph.getNode('r')?.fills)
    }
  )
})

test('page export ignores stale active modes from unreferenced empty collections', async () => {
  const { graph } = await io.readDocument({
    name: 'plain.pen',
    data: bytes('{"version":"2.21","children":[{"id":"r","type":"rectangle"}]}')
  })
  const result = await io.exportContent('pen', {
    graph,
    target: { scope: 'page', pageId: graph.getPages()[0].id }
  })
  expect(result.extension).toBe('pen')
})
