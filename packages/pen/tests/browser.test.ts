import { expect, test } from 'bun:test'

import {
  buildPenGraph,
  inspectPenCompatibility,
  parsePenFile,
  PenExportError,
  writePenDocument,
  writePenFile,
  type PenNode
} from '@open-pencil/pen'
import { SceneGraph } from '@open-pencil/scene-graph'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'

const browserURL = OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl
const browser = {
  type: 'browser',
  id: 'preview',
  x: 80,
  y: 100,
  width: 430,
  height: 300,
  url: 'http://127.0.0.1:8123/'
}

function document(...children: PenNode[]) {
  return {
    version: '2.26',
    fileToken: 'preview-fixture',
    children: [{ id: 'page', type: 'page', name: 'Page 1', children }]
  }
}

test('preserves ordered Pen 2.26 Browser layers, geometry and names', () => {
  const second = {
    ...browser,
    id: 'second-preview',
    title: 'Citrus worktree',
    x: 554,
    url: 'https://example.invalid'
  }
  const input = document(browser, second)
  const graph = parsePenFile(JSON.stringify(input))
  const page = graph.getPages()[0]
  const layers = graph.getChildren(page.id)
  expect(
    layers.map(({ id, type, name, x, y, width, height, pluginData }) => ({
      id,
      type,
      name,
      x,
      y,
      width,
      height,
      url: readPluginData(pluginData, browserURL)
    }))
  ).toEqual([
    { ...browser, type: 'FRAME', name: 'Browser' },
    {
      ...browser,
      id: second.id,
      type: 'FRAME',
      name: 'Citrus worktree',
      x: second.x,
      url: second.url
    }
  ])
  const exported = writePenDocument(graph)
  expect(exported.version).toBe('2.26')
  expect(exported.fileToken).toBe(input.fileToken)
  expect(exported.children[0]?.children).toEqual([
    browser,
    { ...browser, id: second.id, name: second.title, x: second.x, url: second.url }
  ])
  const reopened = parsePenFile(writePenFile(graph))
  expect(reopened.getNode(second.id)?.name).toBe(second.title)
  expect(readPluginData(reopened.getNode(browser.id)?.pluginData, browserURL)).toBe(browser.url)
})

test.each([
  ['about:blank', '/url'],
  ['file:///private/data.html', '/url'],
  ['https://user:pass@example.invalid', '/url'],
  ['http://tauri.localhost/', '/url'],
  ['brutal-document-html://localhost/session/document/site/local.html', '/url'],
  ['../Shared%20Site/../parent.html', '/url'],
  ['../Shared%20Site/%2e%2e/parent.html', '/url'],
  ['./site/%2e%2e/local.html', '/url'],
  [42, '/url']
])('rejects unsupported browser addresses %s', (url, suffix) => {
  expect(inspectPenCompatibility(document({ ...browser, url }))).toContainEqual(
    expect.objectContaining({ code: 'unsupported-field', path: `/children/0/children/0${suffix}` })
  )
})

test.each([
  './site/sub%20folder/local.html?view=sample#heading',
  '../Shared%20Site/parent.html?view=sample#heading',
  '../../Shared%20Site/parent.html'
])('preserves only the relative Browser definition across Pen save and reopen (%s)', (url) => {
  const graph = parsePenFile(JSON.stringify(document({ ...browser, url })))
  const saved = writePenFile(graph)
  const reopened = parsePenFile(saved)
  expect(readPluginData(reopened.getNode(browser.id)?.pluginData, browserURL)).toBe(url)
  expect(writePenDocument(reopened).children[0]?.children).toEqual([{ ...browser, url }])
})

test('rejects nested or legacy Browser layers and refuses unknown Browser fields', () => {
  const nested = document({ type: 'frame', id: 'frame', children: [browser] })
  expect(inspectPenCompatibility(nested)).toContainEqual(
    expect.objectContaining({
      code: 'unsupported-node',
      path: '/children/0/children/0/children/0/type'
    })
  )
  expect(
    inspectPenCompatibility({ version: '2.25', children: [browser] }).map(({ path }) => path)
  ).toEqual(['/children/0/type', '/children/0/url'])
  expect(inspectPenCompatibility(document({ ...browser, rotation: 20 }))).toContainEqual(
    expect.objectContaining({ code: 'unsupported-field', path: '/children/0/children/0/rotation' })
  )
})

test('exports a native Browser frame in 2.26 and refuses unrepresentable frame edits', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const node = graph.createNode('FRAME', page.id, {
    width: browser.width,
    height: browser.height,
    name: 'Native browser',
    pluginData: withPluginData([], browserURL, browser.url)
  })
  expect(writePenDocument(graph)).toMatchObject({
    version: '2.26',
    children: [{ type: 'page', children: [{ type: 'browser', id: node.id, url: browser.url }] }]
  })
  graph.updateNode(node.id, { rotation: 10 })
  expect(() => writePenDocument(graph)).toThrow(PenExportError)
  expect(() => writePenDocument(graph)).toThrow('/children/0/children/0/rotation')
  expect(() =>
    buildPenGraph(document({ ...browser, name: 'Display name', title: 'Different title' }))
  ).toThrow('/children/0/children/0/title')
})

test('keeps independent Browser viewports across save and reopen without adding defaults', () => {
  const layers = [
    { ...browser, scrollX: 0, scrollY: 320, deviceId: 'phone' },
    {
      ...browser,
      id: 'tablet',
      scrollX: 160,
      scrollY: 720,
      zoom: 1.25,
      deviceId: 'tablet-landscape'
    },
    { ...browser, id: 'default' }
  ]
  const graph = parsePenFile(JSON.stringify(document(...layers)))
  const reopened = parsePenFile(writePenFile(graph))
  expect(writePenDocument(reopened).children[0]?.children).toEqual(layers)
})

test.each([
  ['scrollX', '40'],
  ['scrollY', null],
  ['zoom', 0],
  ['deviceId', '']
])('rejects invalid Browser viewport values at %s', (field, value) => {
  expect(inspectPenCompatibility(document({ ...browser, [field]: value }))).toContainEqual(
    expect.objectContaining({ code: 'unsupported-field', path: `/children/0/children/0/${field}` })
  )
})

test('refuses to silently drop corrupt or conflicting Browser viewports', () => {
  const graph = parsePenFile(JSON.stringify(document({ ...browser, zoom: 1.25 })))
  const data = graph.getNode(browser.id)?.pluginData ?? []
  const field = OPEN_PENCIL_PLUGIN_DATA.canvasBrowserViewport
  const entry = withPluginData([], field, { zoom: 2 })
  graph.updateNode(browser.id, { pluginData: [...data, ...entry] })
  expect(() => writePenDocument(graph)).toThrow('/children/0/children/0/pluginData')
  graph.updateNode(browser.id, { pluginData: withPluginData(data, field, { zoom: -1 }) })
  expect(() => writePenDocument(graph)).toThrow('/children/0/children/0/pluginData')
})
