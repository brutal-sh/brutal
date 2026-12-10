import { sceneGraphFromStyledHTML } from '@open-pencil/core/io/formats/html/layers'
import { createSVGNodes } from '@open-pencil/core/io/formats/svg'
import type { DesignDocument, DesignElement } from '@open-pencil/dom-css'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { OPEN_PENCIL_PLUGIN_DATA, withPluginData } from '@open-pencil/scene-graph/plugin-data'

import type { ExtractedPage, ExtractedNode } from './schema'

/** Reuse CSS paint/text conversion, then retain the measured page's fixed geometry. */
export function extractedPageToGraph(page: ExtractedPage) {
  const root: DesignElement = {
    type: 'element',
    tagName: 'div',
    attrs: { id: 'browser-page-root' },
    children: [],
    computedStyle: {
      width: `${page.width}px`,
      height: `${page.height}px`,
      'background-color': page.background
    }
  }
  const elements = new Map<string, DesignElement>()
  const sources = new Map(page.nodes.map((node) => [node.id, node]))
  for (const node of page.nodes) {
    const element = measuredElement(node)
    elements.set(node.id, element)
    const parent = node.parentId === null ? root : elements.get(node.parentId)
    if (!parent) throw new Error(`${node.path}: the parent element is missing.`)
    parent.children.push(element)
  }
  const document: DesignDocument = { type: 'document', children: [root] }
  const graph = sceneGraphFromStyledHTML(document, { pageName: page.title || 'Browser import' })
  const importedRoot = [...graph.nodes.values()].find((node) => node.name === 'browser-page-root')
  if (!importedRoot) throw new Error('The page could not be converted to editable layers.')
  // Keep the full URL for pre-import identity checks only. Query and hash can contain credentials.
  const source = new URL(page.url)
  source.search = ''
  source.hash = ''
  retainMeasuredGeometry(graph, sources, source.href)
  importedRoot.name = page.title || source.hostname
  importedRoot.width = page.width
  importedRoot.height = page.height
  importedRoot.clipsContent = true
  importedRoot.pluginData.push({
    pluginId: 'open-pen-browser',
    key: 'source',
    value: JSON.stringify({
      url: source.href,
      viewportWidth: page.viewportWidth,
      viewportHeight: page.viewportHeight,
      layout: 'fixed'
    })
  })
  return { graph, root: importedRoot }
}

function measuredElement(node: ExtractedNode): DesignElement {
  const element: DesignElement = {
    type: 'element',
    tagName: node.image ? 'img' : 'div',
    attrs: { id: node.id },
    children: node.type === 'text' ? [{ type: 'text', text: node.text ?? '' }] : [],
    computedStyle: {
      ...node.style,
      width: `${node.box.width}px`,
      height: `${node.box.height}px`,
      'box-sizing': 'border-box',
      display: 'block',
      position: 'absolute'
    }
  }
  if (node.image) element.attrs.src = node.image
  if (node.type === 'text' && element.computedStyle)
    Object.assign(element.computedStyle, {
      'background-color': 'transparent',
      'box-shadow': 'none',
      'border-top-left-radius': '0',
      'border-top-right-radius': '0',
      'border-bottom-left-radius': '0',
      'border-bottom-right-radius': '0',
      overflow: 'visible',
      'border-top-width': '0',
      'border-right-width': '0',
      'border-bottom-width': '0',
      'border-left-width': '0',
      opacity: '1'
    })
  return element
}

const rasterLabels = {
  'workbench-grid': 'Workbench grid (image)',
  'image-comparison': 'Comparison artwork (image)'
}

function retainMeasuredGeometry(
  graph: SceneGraph,
  sources: Map<string, ExtractedNode>,
  sourceUrl: string
) {
  for (const node of graph.nodes.values()) {
    if (node.type !== 'FRAME') continue
    node.layoutMode = 'NONE'
    node.primaryAxisSizing = 'FIXED'
    node.counterAxisSizing = 'FIXED'
    node.paddingTop = node.paddingRight = node.paddingBottom = node.paddingLeft = 0
    const source = sources.get(node.name)
    if (!source) continue
    const parentBox = source.parentId ? sources.get(source.parentId)?.box : undefined
    Object.assign(node, {
      x: source.box.x - (parentBox?.x ?? 0),
      y: source.box.y - (parentBox?.y ?? 0),
      width: source.box.width,
      height: source.box.height,
      rotation: source.rotation ?? node.rotation,
      layoutPositioning: 'ABSOLUTE'
    })
    node.name = source.rasterized ? rasterLabels[source.rasterized] : source.tag
    if (source.type === 'text') node.name = source.text?.trim().slice(0, 48) || 'Text'
    if (source.attributes) {
      node.pluginData.push({
        pluginId: 'open-pen-browser',
        key: 'dom-import',
        value: JSON.stringify({
          ...source.attributes,
          type: 'dom-import',
          sourceUrl,
          tag: source.tag
        })
      })
    }
    if (source.type === 'text') retainMeasuredText(graph.getChildren(node.id), source)
    if (source.svg) appendInlineSVG(graph, node, source.svg, source.path)
  }
}

function appendInlineSVG(
  graph: SceneGraph,
  node: SceneNode,
  { d, fill, fillRule, viewBox }: NonNullable<ExtractedNode['svg']>,
  path: string
) {
  const { x, y, width, height } = viewBox
  const markup = `<svg xmlns="http://www.w3.org/2000/svg" width="${node.width}" height="${node.height}" viewBox="${x} ${y} ${width} ${height}"><path d="${d}" fill="${fill}" fill-rule="${fillRule}"/></svg>`
  const frame = createSVGNodes(graph, node.id, markup)
  const vector = frame && graph.getChildren(frame.id)[0]
  if (!frame || vector?.type !== 'VECTOR')
    throw new Error(`${path}: inline SVG path could not be converted.`)
  graph.reparentNode(vector.id, node.id)
  graph.deleteNode(frame.id)
}

function retainMeasuredText(children: SceneNode[], source: ExtractedNode) {
  for (const text of children) {
    if (text.type !== 'TEXT') continue
    text.pluginData = withPluginData(
      text.pluginData,
      OPEN_PENCIL_PLUGIN_DATA.browserTextRendering,
      'paragraph'
    )
    // Retain the numeric weight of the macOS generic's variable face.
    if (text.fontFamily.toLowerCase() === 'ui-monospace')
      text.fontVariations = [{ axis: 'wght', value: text.fontWeight }]
    Object.assign(text, {
      x: 0,
      y: 0,
      width: source.box.width,
      height: source.box.height,
      // A different font revision may measure wider than WebKit's painted line.
      textAutoResize: source.singleLine ? 'WIDTH_AND_HEIGHT' : 'NONE',
      layoutPositioning: 'ABSOLUTE'
    })
  }
}
