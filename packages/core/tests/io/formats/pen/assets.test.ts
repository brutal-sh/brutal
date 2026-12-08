import { describe, expect, test } from 'bun:test'

import { getNodeOrThrow } from '#core-tests/helpers/assert'
import { fromUint8Array, toUint8Array } from 'js-base64'

import { createEditor } from '@open-pencil/core'
import type { IconData, IconProvider } from '@open-pencil/core/icons'
import { IORegistry, penFormat } from '@open-pencil/core/io'
import { parsePenDocument, type PenNode } from '@open-pencil/pen'
import type { Fill } from '@open-pencil/scene-graph'
import { copyFills } from '@open-pencil/scene-graph/copy'
import { applyGradientTransform } from '@open-pencil/scene-graph/gradient'
import {
  iconDrawing,
  isIconModified,
  readIcon,
  type IconOptions
} from '@open-pencil/scene-graph/icons'
import { syncInstance } from '@open-pencil/scene-graph/instances'
import { parseSVGPath } from '@open-pencil/scene-graph/parse-path'

// A 2 × 1 PNG.
const PNG = toUint8Array(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADElEQVR4nGP8zwACAAYIAQFazwZIAAAAAElFTkSuQmCC'
)

interface IconRequest {
  names: string[]
  options?: IconOptions
}

interface IconPaintCase {
  name: string
  fill: PenNode['fill']
  expected: Partial<Fill>[]
}

function iconProvider(available: string[], requested: IconRequest[]): IconProvider {
  const glyph = (name: string, size: number, options?: IconOptions): IconData => {
    const [prefix = '', iconName = ''] = name.split(':')
    return {
      prefix,
      name: iconName,
      width: size,
      height: size,
      paths: [
        {
          vectorNetwork: parseSVGPath(`M0 0H${size}V${size}Z`),
          fill: 'currentColor',
          stroke: null,
          strokeWidth: 0,
          strokeCap: 'butt',
          strokeJoin: 'miter'
        }
      ],
      ...(options ? { options } : {})
    }
  }
  return {
    async icons(names, size, options) {
      requested.push(options ? { names: [...names], options } : { names: [...names] })
      return new Map(
        names
          .filter((name) => available.includes(name))
          .map((name) => [name, glyph(name, size, options)])
      )
    },
    search: () => Promise.resolve({ icons: [], total: 0, collections: {} }),
    previews: () => Promise.resolve(new Map()),
    collections: () => Promise.resolve([]),
    browse: () => Promise.resolve([])
  }
}

const io = new IORegistry([penFormat])

function penBytes(children: unknown[]) {
  return new TextEncoder().encode(JSON.stringify({ version: '2.21', children }))
}

describe('penFormat.readDocument — assets', () => {
  test('preserves an unavailable legacy icon in Save As and draws it when it becomes available', async () => {
    const data = penBytes([
      {
        id: 'missing',
        type: 'icon_font',
        iconFontFamily: 'lucide',
        iconFontName: 'missing-glyph',
        width: 64,
        height: 48,
        fill: '#F1BD54'
      },
      { id: 'control', type: 'rectangle', width: 100, height: 40, fill: '#674D9A' }
    ])
    const input = { name: 'missing.pen', data }
    const { graph } = await io.readDocument(input, { icons: iconProvider([], []) })
    expect(graph.getChildren('missing')).toHaveLength(0)
    graph.updateNode('control', { name: 'Edited control', width: 140 })

    const saved = await io.writeDocument('pen', graph)
    if (typeof saved.data !== 'string') throw new Error('Expected .pen text')
    const output = parsePenDocument(saved.data)
    expect(output.children[0]).toMatchObject({
      id: 'missing',
      type: 'icon',
      library: 'lucide',
      icon: 'missing-glyph',
      width: 64,
      height: 48,
      fill: [{ type: 'color', color: '#F1BD54', enabled: true }]
    })
    expect(output.children[1]).toMatchObject({ id: 'control', name: 'Edited control', width: 140 })

    const { graph: reopened } = await io.readDocument(
      { ...input, data: new TextEncoder().encode(saved.data) },
      { icons: iconProvider(['lucide:missing-glyph'], []) }
    )
    expect(reopened.getChildren('missing')).toHaveLength(1)
    expect(readIcon(getNodeOrThrow(reopened, 'missing'))?.name).toBe('lucide:missing-glyph')
    expect(getNodeOrThrow(reopened, 'missing').fills).toEqual(
      getNodeOrThrow(graph, 'missing').fills
    )

    for (const path of reopened.getChildren('missing')) reopened.deleteNode(path.id)
    await expect(io.writeDocument('pen', reopened)).rejects.toThrow('Cannot export')
  })

  test('attempts an unavailable resolved variant once and keeps its weight and paint through sync', async () => {
    const requested: IconRequest[] = []
    const base = iconProvider(['material-symbols-rounded:home'], requested)
    const icons: IconProvider = {
      ...base,
      async icons(names, size, options) {
        if (options?.wght === 700) {
          requested.push({ names: [...names], options })
          throw new Error('Fixture variant unavailable')
        }
        return base.icons(names, size, options)
      }
    }
    const { graph } = await io.readDocument(
      {
        name: 'missing-variant.pen',
        data: penBytes([
          {
            id: 'main',
            type: 'frame',
            reusable: true,
            width: 100,
            height: 100,
            children: [
              {
                id: 'glyph',
                type: 'icon',
                library: 'Material Symbols Rounded',
                icon: 'home',
                weight: 200,
                width: 64,
                height: 64,
                fill: '#1288AA80'
              }
            ]
          },
          { id: 'instance', type: 'ref', ref: 'main', descendants: { glyph: { weight: 700 } } }
        ])
      },
      { icons }
    )
    expect(requested).toEqual([
      { names: ['material-symbols-rounded:home'], options: { wght: 200 } },
      { names: ['material-symbols-rounded:home'], options: { wght: 700 } }
    ])
    const [glyph] = graph.getChildren('instance')
    if (!glyph) throw new Error('Nested icon missing')
    expect(readIcon(glyph)?.options?.wght).toBe(700)
    expect(graph.getChildren(glyph.id)).toHaveLength(0)
    const fills = copyFills(glyph.fills)
    expect(fills[0]?.opacity).toBe(128 / 255)
    syncInstance(graph, 'instance')
    expect(readIcon(getNodeOrThrow(graph, glyph.id))?.options?.wght).toBe(700)
    expect(getNodeOrThrow(graph, glyph.id).fills).toEqual(fills)
    expect(requested).toHaveLength(2)
  })

  test.each([
    { name: 'missing', fill: undefined, expected: [] },
    { name: 'empty', fill: [], expected: [] },
    {
      name: 'disabled',
      fill: { type: 'color', color: '#FFFFFF', enabled: false },
      expected: [{ type: 'SOLID', visible: false }]
    },
    {
      name: 'alpha',
      fill: '#FFFFFF80',
      expected: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 128 / 255 }, opacity: 128 / 255 }]
    },
    {
      name: 'multiple',
      fill: ['#FF0000', '#0000FF80'],
      expected: [
        { type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } },
        { type: 'SOLID', color: { r: 0, g: 0, b: 1, a: 128 / 255 }, opacity: 128 / 255 }
      ]
    },
    {
      name: 'wide gradient',
      fill: {
        type: 'gradient',
        gradientType: 'linear',
        rotation: 270,
        opacity: 0.8,
        colors: [
          { color: '#FF0000', position: 0 },
          { color: '#0000FF', position: 1 }
        ]
      },
      expected: [{ type: 'GRADIENT_LINEAR', opacity: 0.8 }]
    }
  ] satisfies IconPaintCase[])(
    'keeps $name icon paint on tinted fills and strokes',
    async ({ fill, expected, name }: IconPaintCase) => {
      const provider = iconProvider(['lucide:heart'], [])
      const sourceIcons = provider.icons
      provider.icons = async (...args) => {
        const result = await sourceIcons(...args)
        for (const icon of result.values()) {
          const [path] = icon.paths
          if (!path) throw new Error('Fixture glyph missing')
          icon.paths = [
            { ...path, fillOpacity: 0.5 },
            {
              ...path,
              fill: null,
              stroke: 'currentColor',
              strokeWidth: 2,
              strokeCap: 'round',
              strokeJoin: 'round'
            }
          ]
        }
        return result
      }
      const { graph } = await io.readDocument(
        {
          name: 'icon-paints.pen',
          data: penBytes([
            {
              id: 'painted',
              type: 'icon',
              library: 'lucide',
              icon: 'heart',
              width: 48,
              height: 24,
              fill
            }
          ])
        },
        { icons: provider }
      )
      const frame = getNodeOrThrow(graph, 'painted')
      const [filled, stroked] = graph.getChildren(frame.id)
      expect(frame.fills).toHaveLength(expected.length)
      expect(filled.fills).toHaveLength(expected.length)
      expect(stroked.strokes).toHaveLength(expected.length)
      for (const [index, paint] of expected.entries()) {
        expect(filled.fills[index]).toMatchObject({ ...paint, opacity: (paint.opacity ?? 1) * 0.5 })
        expect(stroked.strokes[index]).toMatchObject({ ...paint, weight: 2 })
        expect(filled.fills[index].color).not.toBe(stroked.strokes[index].color)
      }
      expect(isIconModified(graph, frame)).toBe(false)
      const baseline = readIcon(frame)?.drawing
      if (!baseline) throw new Error('Icon drawing baseline missing')
      expect(iconDrawing(graph, frame)).toEqual(baseline)
      expect(filled.x).toBe(12)
      if (name === 'wide gradient') {
        const transform = filled.fills[0].gradientTransform
        if (!transform) throw new Error('Gradient transform missing')
        expect(applyGradientTransform(transform, { x: 0, y: 0.5 }).x).toBeCloseTo(0.25)
        expect(applyGradientTransform(transform, { x: 1, y: 0.5 }).x).toBeCloseTo(0.75)
      }
    }
  )

  test('a loaded named icon stays editable through recolor, save and reopen', async () => {
    const provider = iconProvider(['lucide:heart'], [])
    const { graph } = await io.readDocument(
      {
        name: 'icon.pen',
        data: penBytes([
          {
            id: 'glyph',
            type: 'icon',
            name: 'Icon',
            library: 'lucide',
            icon: 'heart',
            x: 12.5,
            y: 33.25,
            width: 24,
            height: 24,
            fill: '#FFFFFF'
          }
        ])
      },
      { icons: provider }
    )
    const frame = getNodeOrThrow(graph, 'glyph')
    expect(readIcon(frame)?.drawing).toEqual(expect.any(String))
    const editor = createEditor({ graph, icons: provider })
    try {
      editor.setIconColor(frame.id, { r: 1, g: 0, b: 0, a: 1 })
      const saved = await io.writeDocument('pen', graph)
      const reopened = await io.readDocument(
        {
          name: 'reopened-icon.pen',
          data: typeof saved.data === 'string' ? new TextEncoder().encode(saved.data) : saved.data
        },
        { icons: provider }
      )
      const after = getNodeOrThrow(reopened.graph, frame.id)
      expect(after).toMatchObject({ name: 'Icon', x: 12.5, y: 33.25, width: 24, height: 24 })
      expect(readIcon(after)).toMatchObject({ name: 'lucide:heart', drawing: expect.any(String) })
      expect(reopened.graph.getChildren(after.id)[0]?.fills[0]?.color).toEqual({
        r: 1,
        g: 0,
        b: 0,
        a: 1
      })
      await io.writeDocument('pen', reopened.graph)
    } finally {
      editor.dispose()
    }
  })

  test('reads and reopens an object image stroke without losing its image bytes', async () => {
    const asked: string[] = []
    const { graph } = await io.readDocument({
      name: 'stroke.pen',
      data: penBytes([
        {
          id: 'line',
          type: 'line',
          width: 80,
          height: 0,
          stroke: {
            thickness: 3,
            fill: { type: 'image', url: './stroke.png' }
          }
        }
      ]),
      readAsset: async (path) => {
        asked.push(path)
        return PNG
      }
    })
    expect(asked).toEqual(['./stroke.png'])
    const first = getNodeOrThrow(graph, 'line').strokes[0]
    expect(first.type).toBe('IMAGE')
    const saved = await io.writeDocument('pen', graph)
    const reopened = await io.readDocument({
      name: 'reopened.pen',
      data: typeof saved.data === 'string' ? new TextEncoder().encode(saved.data) : saved.data
    })
    const stroke = getNodeOrThrow(reopened.graph, 'line').strokes[0]
    expect(stroke.dashPattern).toEqual([])
    expect(reopened.graph.images.get(stroke.imageHash ?? '')).toEqual(PNG)
  })
  test('draws every library from its set, Material Symbols at their weight', async () => {
    const requested: IconRequest[] = []
    const icons = iconProvider(['lucide:house', 'material-symbols-outlined:home'], requested)
    const { graph } = await io.readDocument(
      {
        name: 'icons.pen',
        data: penBytes([
          { id: 'house', type: 'icon', library: 'lucide', icon: 'house', width: 48, height: 48 },
          {
            id: 'symbol',
            type: 'icon',
            library: 'Material Symbols Outlined',
            icon: 'home',
            weight: 650,
            width: 48,
            height: 48
          }
        ])
      },
      { icons }
    )
    expect(requested).toEqual(
      expect.arrayContaining([
        { names: ['lucide:house'] },
        { names: ['material-symbols-outlined:home'], options: { wght: 650 } }
      ])
    )
    expect(readIcon(getNodeOrThrow(graph, 'house'))).toMatchObject({ name: 'lucide:house' })
    expect(readIcon(getNodeOrThrow(graph, 'symbol'))).toMatchObject({
      name: 'material-symbols-outlined:home',
      options: { wght: 650 }
    })
    expect(graph.getChildren('symbol').map((glyph) => glyph.type)).toEqual(['VECTOR'])
  })

  test('reads image files through the host and leaves unreadable ones unpainted', async () => {
    const asked: string[] = []
    const { graph } = await io.readDocument(
      {
        name: 'images.pen',
        data: penBytes([
          {
            id: 'photo',
            type: 'rectangle',
            width: 20,
            height: 10,
            fill: { type: 'image', url: './photo.png' }
          },
          {
            id: 'gone',
            type: 'rectangle',
            width: 20,
            height: 10,
            fill: { type: 'image', url: './gone.png' }
          }
        ]),
        readAsset: async (path) => {
          asked.push(path)
          return path === './photo.png' ? PNG : null
        }
      },
      { icons: iconProvider([], []) }
    )
    expect([...asked].sort()).toEqual(['./gone.png', './photo.png'])
    expect(graph.getNode('photo')?.fills[0]?.type).toBe('IMAGE')
    expect(graph.getNode('gone')?.fills[0]).toMatchObject({
      type: 'IMAGE',
      imageSource: { url: './gone.png', hash: '', unavailable: 'missing' }
    })
    expect(graph.getNode('gone')?.fills[0]?.imageHash).toBeUndefined()
  })

  test('saves unrelated edits while a linked image is invalid and recovers it on reopen', async () => {
    const url = './assets/qa%20pattern.png'
    const paint = {
      type: 'image',
      url,
      mode: 'cover',
      opacity: 0.5,
      transform: [2, 0, 0, 1, -0.5, 0]
    } as const
    const { graph } = await io.readDocument({
      name: 'linked-image.pen',
      data: penBytes([
        {
          id: 'photo',
          type: 'rectangle',
          width: 160,
          height: 100,
          fill: { ...paint, transform: [...paint.transform] }
        },
        { id: 'control', type: 'rectangle', name: 'Original name', fill: '#2068D1' }
      ]),
      readAsset: async () => new TextEncoder().encode('invalid PNG contents')
    })
    expect(getNodeOrThrow(graph, 'photo').fills[0]?.imageSource).toMatchObject({
      url,
      hash: '',
      unavailable: 'invalid'
    })
    graph.updateNode('control', { name: 'Edited name' })

    const saved = await io.writeDocument('pen', graph)
    const bytes = typeof saved.data === 'string' ? new TextEncoder().encode(saved.data) : saved.data
    const output = parsePenDocument(new TextDecoder().decode(bytes))
    expect(output.children.find((node) => node.id === 'photo')?.fill).toMatchObject([paint])
    expect(output.children.find((node) => node.id === 'control')?.name).toBe('Edited name')

    const reopened = await io.readDocument({
      name: 'linked-image.pen',
      data: bytes,
      readAsset: async (path) => (path === './assets/qa pattern.png' ? PNG : null)
    })
    const photo = getNodeOrThrow(reopened.graph, 'photo')
    expect(photo).toMatchObject({ width: 160, height: 100 })
    expect(reopened.graph.images.get(photo.fills[0]?.imageHash ?? '')).toEqual(PNG)
    expect(getNodeOrThrow(reopened.graph, 'control').name).toBe('Edited name')
  })

  test('decodes data URLs as URLs, without the host', async () => {
    const encoded = fromUint8Array(PNG)
    const { graph } = await io.readDocument(
      {
        name: 'inline.pen',
        data: penBytes([
          {
            id: 'plain',
            type: 'rectangle',
            fill: { type: 'image', url: `data:image/png;base64,${encoded}` }
          },
          {
            id: 'named',
            type: 'rectangle',
            fill: { type: 'image', url: `DATA:image/png;name=a.png;base64,${encoded}` }
          },
          {
            id: 'broken',
            type: 'rectangle',
            fill: { type: 'image', url: 'data:image/png;base64,!!!' }
          }
        ])
      },
      { icons: iconProvider([], []) }
    )
    expect(graph.getNode('plain')?.fills[0]?.type).toBe('IMAGE')
    expect(graph.getNode('named')?.fills[0]?.type).toBe('IMAGE')
    expect(graph.getNode('broken')?.fills).toEqual([])
  })
})
