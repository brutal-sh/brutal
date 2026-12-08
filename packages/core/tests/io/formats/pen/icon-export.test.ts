import { expect, test } from 'bun:test'
import { join } from 'node:path'

import { getNodeOrThrow } from '#core-tests/helpers/assert'
import { FIXTURES } from '#core-tests/helpers/paths'

import { createEditor } from '@open-pencil/core'
import { createMaterialSymbolsProvider } from '@open-pencil/core/icons'
import { IORegistry, penFormat } from '@open-pencil/core/io'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { PenExportError, parsePenDocument } from '@open-pencil/pen'
import { iconDrawing, readIcon } from '@open-pencil/scene-graph/icons'
import { syncInstance } from '@open-pencil/scene-graph/instances'
import { OPEN_PENCIL_PLUGIN_DATA, readPluginData } from '@open-pencil/scene-graph/plugin-data'

async function materialProvider() {
  const font = await Bun.file(
    join(FIXTURES, 'fonts', 'MaterialSymbolsRounded-home-dark_mode.ttf')
  ).arrayBuffer()
  return createMaterialSymbolsProvider(
    Object.assign(
      async (input: string | URL | Request) => {
        const url = new URL(String(input))
        return url.hostname === 'fonts.googleapis.com'
          ? new Response(
              '@font-face { src: url(https://fonts.gstatic.com/owned-fixture.ttf) format("truetype"); }'
            )
          : new Response(font)
      },
      { preconnect: fetch.preconnect }
    )
  )
}

test('round-trips an offline legacy Lucide icon owned by a slot instance', async () => {
  const io = new IORegistry([penFormat])
  const source = {
    version: '2.6',
    children: [
      { id: 'master', type: 'frame', reusable: true, width: 120, height: 40, slot: [] },
      {
        id: 'instance',
        type: 'ref',
        ref: 'master',
        children: [
          {
            id: 'menu',
            type: 'icon_font',
            iconFontFamily: 'lucide',
            iconFontName: 'ellipsis',
            width: 16,
            height: 16,
            fill: '#565E75'
          }
        ]
      }
    ]
  }
  const read = (json: string) =>
    io.readDocument({ name: 'slot.pen', data: new TextEncoder().encode(json) })
  const { graph } = await read(JSON.stringify(source))
  const menu = getNodeOrThrow(graph, 'menu')
  expect(menu).toMatchObject({ type: 'FRAME', width: 16, height: 16 })
  expect(readIcon(menu)?.name).toBe('lucide:ellipsis')
  const drawing = iconDrawing(graph, menu)
  expect(graph.getChildren(menu.id)).toHaveLength(3)
  const saved = await io.writeDocument('pen', graph)
  if (typeof saved.data !== 'string') throw new Error('Expected .pen text')
  const pen = parsePenDocument(saved.data)
  expect(pen.children[1]).toMatchObject({
    ref: 'master',
    children: [{ id: 'menu', type: 'icon', library: 'lucide', icon: 'ellipsis' }]
  })
  const { graph: reopened } = await read(saved.data)
  expect(iconDrawing(reopened, getNodeOrThrow(reopened, 'menu'))).toEqual(drawing)
})

test('round-trips an inherited icon and a glyph swap inside a reusable component', async () => {
  const io = new IORegistry([penFormat])
  const source = {
    version: '2.21',
    children: [
      {
        id: 'card',
        type: 'frame',
        reusable: true,
        width: 120,
        height: 48,
        children: [
          {
            id: 'glyph',
            name: 'Card symbol',
            type: 'icon',
            library: 'lucide',
            icon: 'heart',
            width: 16,
            height: 16,
            fill: '#565E75'
          }
        ]
      },
      { id: 'plain', type: 'ref', ref: 'card' },
      {
        id: 'changed',
        type: 'ref',
        ref: 'card',
        descendants: { glyph: { icon: 'star', name: 'Favorite', fill: '#323D94' } }
      }
    ]
  }
  const read = (json: string) =>
    io.readDocument({ name: 'component-glyph.pen', data: new TextEncoder().encode(json) })
  const { graph } = await read(JSON.stringify(source))
  const saved = await io.writeDocument('pen', graph)
  if (typeof saved.data !== 'string') throw new Error('Expected .pen text')
  const document = parsePenDocument(saved.data)
  expect(document.children.map(({ id }) => id)).toEqual(['card', 'plain', 'changed'])
  expect(document.children[0]?.children?.[0]).toMatchObject({
    type: 'icon',
    icon: 'heart',
    name: 'Card symbol'
  })
  expect(document.children[1]?.descendants).toBeUndefined()
  expect(document.children[2]?.descendants?.glyph).toMatchObject({
    icon: 'star',
    name: 'Favorite'
  })
  const { graph: reopened } = await read(saved.data)
  for (const id of ['card', 'plain', 'changed']) {
    const current = graph.getChildren(id)[0]
    const loaded = reopened.getChildren(id)[0]
    if (!current || !loaded) throw new Error('Expected a named glyph in the component')
    expect(loaded).toMatchObject({ name: current.name, fills: current.fills, type: 'INSTANCE' })
    expect(readIcon(loaded)?.name).toBe(readIcon(current)?.name)
    expect(reopened.getChildren(loaded.id).length).toBeGreaterThan(0)
    expect(iconDrawing(reopened, loaded)).toBe(iconDrawing(graph, current))
  }
  const sourcePage = graph.getPages().find((page) => page.name === 'Icons')
  if (!sourcePage) throw new Error('Expected the generated icon page')
  graph.createNode('RECTANGLE', sourcePage.id, { name: 'Author added this shape' })
  const withShape = await io.writeDocument('pen', graph)
  if (typeof withShape.data !== 'string') throw new Error('Expected .pen text')
  expect(parsePenDocument(withShape.data).children[1]).toMatchObject({
    name: 'Icons',
    children: [{ type: 'rectangle', name: 'Author added this shape' }]
  })

  const definition = graph.getChildren(sourcePage.id).find((node) => node.type === 'COMPONENT')
  if (!definition) throw new Error('Expected a generated icon definition')
  graph.updateNode(definition.id, { name: 'Author renamed this definition' })
  await expect(io.writeDocument('pen', graph)).rejects.toThrow('An edited icon source')
})

test('legacy Material glyphs keep their box, paint and weight through a named round trip', async () => {
  const icons = await materialProvider()
  const io = new IORegistry([penFormat])
  const source = {
    version: '2.6',
    children: [
      {
        id: 'legacy',
        type: 'icon_font',
        iconFontFamily: 'Material Symbols Rounded',
        iconFontName: 'dark_mode',
        width: 24,
        height: 24,
        weight: 100,
        fill: '#1288AA80'
      },
      {
        id: 'implicit',
        type: 'icon_font',
        iconFontFamily: 'Material Symbols Rounded',
        iconFontName: 'home',
        width: 24,
        height: 24
      }
    ]
  }
  const read = (json: string) =>
    io.readDocument(
      { name: 'legacy-material.pen', data: new TextEncoder().encode(json) },
      { icons }
    )
  const { graph } = await read(JSON.stringify(source))
  const legacy = getNodeOrThrow(graph, 'legacy')
  expect(legacy).toMatchObject({ type: 'FRAME', width: 24, height: 24 })
  expect(readIcon(legacy)).toMatchObject({
    name: 'material-symbols-rounded:dark_mode',
    options: { wght: 100 }
  })
  expect(graph.getChildren('legacy')).toHaveLength(1)
  expect(readIcon(getNodeOrThrow(graph, 'implicit'))?.options?.wght).toBe(400)

  const saved = await io.writeDocument('pen', graph)
  if (typeof saved.data !== 'string') throw new Error('Expected .pen text')
  expect(parsePenDocument(saved.data).children[0]).toMatchObject({
    id: 'legacy',
    type: 'icon',
    library: 'Material Symbols Rounded',
    icon: 'dark_mode',
    width: 24,
    height: 24,
    weight: 100,
    fill: [{ type: 'color', color: '#1288AA80', enabled: true }]
  })
  const { graph: reopened } = await read(saved.data)
  expect(iconDrawing(reopened, getNodeOrThrow(reopened, 'legacy'))).toEqual(
    iconDrawing(graph, legacy)
  )
})

test('Material named export reopens the actual font outline, weight, source size and paint', async () => {
  const icons = await materialProvider()
  const io = new IORegistry([penFormat])
  for (const size of [16, 24, 40, 64, 96.5]) {
    for (const weight of [100, 200, 700]) {
      const source = {
        version: '2.21',
        children: [
          {
            id: 'icon',
            type: 'icon',
            library: 'Material Symbols Rounded',
            icon: 'home',
            width: size,
            height: size,
            weight: 200,
            fill: '#1288AA80'
          }
        ]
      }
      const first = await io.readDocument(
        { name: 'source.pen', data: new TextEncoder().encode(JSON.stringify(source)) },
        { icons }
      )
      const editor = createEditor({ graph: first.graph, icons })
      try {
        await editor.setIconOptions('icon', { wght: weight })
      } finally {
        editor.dispose()
      }
      const before = first.graph
        .getChildren('icon')
        .map(({ vectorNetwork, fills, strokes }) => ({ vectorNetwork, fills, strokes }))
      expect(before.length).toBeGreaterThan(0)
      const exported = await io.exportContent('pen', {
        graph: first.graph,
        target: { scope: 'document' }
      })
      if (typeof exported.data !== 'string') throw new Error('Expected .pen text')
      expect(parsePenDocument(exported.data).children[0]).toMatchObject({
        type: 'icon',
        library: 'Material Symbols Rounded',
        icon: 'home',
        width: size,
        height: size,
        weight
      })
      const second = await io.readDocument(
        { name: 'reopened.pen', data: new TextEncoder().encode(exported.data) },
        { icons }
      )
      expect(readIcon(getNodeOrThrow(second.graph, 'icon'))?.options?.wght).toBe(weight)
      expect(
        second.graph
          .getChildren('icon')
          .map(({ vectorNetwork, fills, strokes }) => ({ vectorNetwork, fills, strokes }))
      ).toEqual(before)
    }
  }
})

test('rectangular source icons reopen with their centered actual-font outline and authored paint', async () => {
  const icons = await materialProvider()
  const io = new IORegistry([penFormat])
  for (const [width, height] of [
    [96, 40],
    [40, 96],
    [96.5, 40.25]
  ]) {
    for (const weight of [200, 700]) {
      const source = {
        version: '2.21',
        children: [
          {
            id: 'rectangular',
            type: 'icon',
            library: 'Material Symbols Rounded',
            icon: 'home',
            width,
            height,
            weight,
            fill: '#1288AA80'
          }
        ]
      }
      const { graph } = await io.readDocument(
        { name: 'rectangular.pen', data: new TextEncoder().encode(JSON.stringify(source)) },
        { icons }
      )
      const size = Math.min(width, height)
      const artwork = graph
        .getChildren('rectangular')
        .map(({ x, y, width, height, vectorNetwork, fills, strokes }) => ({
          x,
          y,
          width,
          height,
          vectorNetwork,
          fills,
          strokes
        }))
      expect(artwork.length).toBeGreaterThan(0)
      expect(artwork[0]).toMatchObject({
        x: (width - size) / 2,
        y: (height - size) / 2,
        width: size,
        height: size
      })
      const saved = await io.writeDocument('pen', graph)
      if (typeof saved.data !== 'string') throw new Error('Expected .pen text')
      expect(parsePenDocument(saved.data).children[0]).toMatchObject({
        type: 'icon',
        width,
        height,
        weight,
        library: 'Material Symbols Rounded',
        icon: 'home'
      })
      const reopened = await io.readDocument(
        { name: 'reopened.pen', data: new TextEncoder().encode(saved.data) },
        { icons }
      )
      expect(
        reopened.graph
          .getChildren('rectangular')
          .map(({ x, y, width, height, vectorNetwork, fills, strokes }) => ({
            x,
            y,
            width,
            height,
            vectorNetwork,
            fills,
            strokes
          }))
      ).toEqual(artwork)
    }
  }
})

test.each(['reset', 'swap'] as const)(
  '%s centers rectangular icons and retains history and named export',
  async (operation) => {
    const icons = await materialProvider()
    const io = new IORegistry([penFormat])
    for (const [width, height] of [
      [96, 40],
      [40, 96]
    ]) {
      const source = {
        version: '2.21',
        children: [
          {
            id: 'rectangular',
            type: 'icon',
            library: 'Material Symbols Rounded',
            icon: 'home',
            weight: 700,
            width,
            height,
            fill: '#1288AA80'
          }
        ]
      }
      const { graph } = await io.readDocument(
        { name: 'source.pen', data: new TextEncoder().encode(JSON.stringify(source)) },
        { icons }
      )
      const artwork = () =>
        graph
          .getChildren('rectangular')
          .map(({ x, y, width, height, vectorNetwork, fills, strokes }) => ({
            x,
            y,
            width,
            height,
            vectorNetwork,
            fills,
            strokes
          }))
      const before = artwork()
      const editor = createEditor({ graph, icons })
      try {
        if (operation === 'reset') await editor.resetIcon('rectangular')
        else await editor.swapIconGlyph('rectangular', 'material-symbols-rounded:dark_mode')
        const size = Math.min(width, height)
        expect(artwork()[0]).toMatchObject({
          x: (width - size) / 2,
          y: (height - size) / 2,
          width: size,
          height: size
        })
        expect(getNodeOrThrow(graph, 'rectangular')).toMatchObject({ width, height })
        const name = operation === 'reset' ? 'home' : 'dark_mode'
        const expected = (
          await icons.icons([`material-symbols-rounded:${name}`], size, { wght: 700 })
        ).get(`material-symbols-rounded:${name}`)
        if (!expected) throw new Error('Expected actual-font glyph')
        expect(artwork().map(({ vectorNetwork }) => vectorNetwork)).toEqual(
          expected.paths.map(({ vectorNetwork }) => vectorNetwork)
        )
        const changed = artwork()
        const saved = await io.writeDocument('pen', graph)
        if (typeof saved.data !== 'string') throw new Error('Expected .pen text')
        expect(parsePenDocument(saved.data).children[0]).toMatchObject({
          type: 'icon',
          icon: name,
          width,
          height,
          weight: 700
        })
        editor.undo.undo()
        expect(artwork()).toEqual(before)
        editor.undo.redo()
        expect(artwork()).toEqual(changed)
        const reopened = await io.readDocument(
          { name: 'reopened.pen', data: new TextEncoder().encode(saved.data) },
          { icons }
        )
        expect(
          reopened.graph
            .getChildren('rectangular')
            .map(({ x, y, width, height, vectorNetwork, fills, strokes }) => ({
              x,
              y,
              width,
              height,
              vectorNetwork,
              fills,
              strokes
            }))
        ).toEqual(changed)
      } finally {
        editor.dispose()
      }
    }
  }
)

test('loads the exact descendant weight and keeps identity, artwork and references through sync', async () => {
  const provider = await materialProvider()
  const requests: (number | string | undefined)[] = []
  const icons = {
    ...provider,
    icons: async (...args: Parameters<typeof provider.icons>) => {
      requests.push(args[2]?.wght)
      return provider.icons(...args)
    }
  }
  const io = new IORegistry([penFormat])
  const source = {
    version: '2.21',
    variables: { weight: { type: 'number', value: 700 } },
    children: [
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
            fill: '#FFFFFF'
          }
        ]
      },
      { id: 'instance', type: 'ref', ref: 'main', descendants: { glyph: { weight: '$weight' } } }
    ]
  }
  const { graph } = await io.readDocument(
    { name: 'nested.pen', data: new TextEncoder().encode(JSON.stringify(source)) },
    { icons }
  )
  const glyph = graph.getChildren('instance').find((node) => readIcon(node))
  if (!glyph) throw new Error('Merged icon missing')
  expect(requests).toEqual([200, 700])
  expect(readIcon(glyph)?.options?.wght).toBe(700)
  const expected = (await provider.icons(['material-symbols-rounded:home'], 64, { wght: 700 })).get(
    'material-symbols-rounded:home'
  )
  if (!expected) throw new Error('Expected actual weighted glyph')
  expect(graph.getChildren(glyph.id).map(({ vectorNetwork }) => vectorNetwork)).toEqual(
    expected.paths.map(({ vectorNetwork }) => vectorNetwork)
  )
  expect(readPluginData(glyph.pluginData, OPEN_PENCIL_PLUGIN_DATA.penIconReferences)).toEqual({
    weight: '$weight'
  })
  syncInstance(graph, 'instance')
  expect(readIcon(getNodeOrThrow(graph, glyph.id))?.options?.wght).toBe(700)
  expect(graph.getChildren(glyph.id).map(({ vectorNetwork }) => vectorNetwork)).toEqual(
    expected.paths.map(({ vectorNetwork }) => vectorNetwork)
  )
  expect(
    readPluginData(
      getNodeOrThrow(graph, glyph.id).pluginData,
      OPEN_PENCIL_PLUGIN_DATA.penIconReferences
    )
  ).toEqual({ weight: '$weight' })
  const reopened = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const restored = [...reopened.nodes.values()].find(
    (node) =>
      readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.penIconReferences)?.weight ===
      '$weight'
  )
  if (!restored) throw new Error('FIG lost the overridden icon')
  expect(readIcon(restored)?.options?.wght).toBe(700)
  expect(reopened.getChildren(restored.id).length).toBeGreaterThan(0)
  expect(readIcon(restored)?.drawing).toBe(iconDrawing(reopened, restored))
})

test.each([
  [{ library: '$family' }, { library: '$family' }],
  [{ icon: '$glyph' }, { icon: '$glyph' }],
  [{ weight: '$weight' }, { weight: '$weight' }],
  [{ weight: '$missing' }, { weight: '$missing' }],
  [
    { library: '$family', icon: '$glyph', weight: '$weight' },
    { library: '$family', icon: '$glyph', weight: '$weight' }
  ]
])(
  'retains identity references through reset and FIG instead of literalizing them: %j',
  async (fields, references) => {
    const icons = await materialProvider()
    const io = new IORegistry([penFormat])
    const source = {
      version: '2.21',
      variables: {
        family: { type: 'string', value: 'Material Symbols Rounded' },
        glyph: { type: 'string', value: 'home' },
        weight: { type: 'number', value: 700 }
      },
      children: [
        {
          id: 'bound',
          type: 'icon',
          library: 'Material Symbols Rounded',
          icon: 'home',
          weight: 200,
          ...fields,
          width: 64,
          height: 64,
          fill: '#FFFFFF'
        }
      ]
    }
    const { graph } = await io.readDocument(
      { name: 'bound.pen', data: new TextEncoder().encode(JSON.stringify(source)) },
      { icons }
    )
    expect(graph.getChildren('bound').length).toBeGreaterThan(0)
    expect(
      readPluginData(
        getNodeOrThrow(graph, 'bound').pluginData,
        OPEN_PENCIL_PLUGIN_DATA.penIconReferences
      )
    ).toEqual(references)
    await expect(io.writeDocument('pen', graph)).rejects.toBeInstanceOf(PenExportError)
    const editor = createEditor({ graph, icons })
    try {
      await editor.resetIcon('bound')
      expect(
        readPluginData(
          getNodeOrThrow(graph, 'bound').pluginData,
          OPEN_PENCIL_PLUGIN_DATA.penIconReferences
        )
      ).toEqual(references)
      const reopened = await parseFigFile((await exportFigFile(graph)).slice().buffer)
      const retained = [...reopened.nodes.values()].find((node) =>
        readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.penIconReferences)
      )
      expect(retained).toBeDefined()
      if (!retained) throw new Error('FIG lost authored icon references')
      expect(
        readPluginData(retained.pluginData, OPEN_PENCIL_PLUGIN_DATA.penIconReferences)
      ).toEqual(references)
      await expect(io.writeDocument('pen', reopened)).rejects.toBeInstanceOf(PenExportError)
    } finally {
      editor.dispose()
    }
  }
)
