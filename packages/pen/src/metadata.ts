import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'
import {
  isPluginDataEntry,
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'

import {
  PEN_BROWSER_SOURCE_METADATA_TYPE,
  PEN_BROWSER_TEXT_METADATA_TYPE,
  PEN_SLIDE_METADATA_TYPE,
  penBrowserSourceMetadataSchema,
  penBrowserSourceSchema,
  penBrowserTextMetadataSchema,
  penDOMMetadataSchema,
  penSlideMetadataSchema
} from './schema'

const { browserTextRendering, slideOrder } = OPEN_PENCIL_PLUGIN_DATA
const storedBrowserSourceSchema = v.pipe(
  v.string(),
  v.maxLength(16384),
  v.parseJson(),
  penBrowserSourceSchema
)
type BrowserSource = v.InferOutput<typeof penBrowserSourceSchema>

function browserSourceEntry(source: BrowserSource) {
  return { pluginId: 'open-pen-browser', key: 'source', value: JSON.stringify(source) }
}

function isBrowserSourceEntry(entry: SceneNode['pluginData'][number]) {
  return entry.pluginId === 'open-pen-browser' && entry.key === 'source'
}

function isDOMEntry(entry: SceneNode['pluginData'][number]) {
  return entry.pluginId === 'open-pen-browser' && entry.key === 'dom-import'
}

function readDOMEntry(node: SceneNode) {
  const entries = node.pluginData.filter(isDOMEntry)
  if (entries.length !== 1 || !['FRAME', 'RECTANGLE', 'TEXT'].includes(node.type)) return undefined
  const parsed = v.safeParse(
    v.pipe(v.string(), v.parseJson(), penDOMMetadataSchema),
    entries[0].value
  )
  return parsed.success ? parsed.output : undefined
}

export function readPenMetadata(node: SceneNode, value: unknown) {
  if (value === undefined) return
  if (v.is(penDOMMetadataSchema, value)) {
    node.pluginData.push({
      pluginId: 'open-pen-browser',
      key: 'dom-import',
      value: JSON.stringify(value)
    })
    return
  }
  if (node.type === 'FRAME') {
    const slide = v.safeParse(penSlideMetadataSchema, value)
    if (slide.success) {
      node.pluginData = withPluginData(node.pluginData, slideOrder, slide.output.order)
      if (slide.output.browserSource)
        node.pluginData.push(browserSourceEntry(slide.output.browserSource))
      return
    }
    const browser = v.safeParse(penBrowserSourceMetadataSchema, value)
    if (browser.success) node.pluginData.push(browserSourceEntry(browser.output.source))
  } else if (node.type === 'TEXT' && v.is(penBrowserTextMetadataSchema, value)) {
    node.pluginData = withPluginData(node.pluginData, browserTextRendering, value.rendering)
    if (value.noWrap && hasBrowserAutoTextLayout(node)) node.maxLines = 1
  }
}

function hasBrowserAutoTextLayout(node: SceneNode): boolean {
  return (
    node.type === 'TEXT' &&
    node.textAutoResize === 'WIDTH_AND_HEIGHT' &&
    node.textTruncation === 'DISABLED' &&
    !/[\r\n]/.test(node.text)
  )
}

/** Pen's auto text already grows on one line. Keep the CSS hint for Brutal's HTML export. */
export function canWriteBrowserTextNoWrap(node: SceneNode): boolean {
  return (
    node.maxLines === 1 &&
    hasBrowserAutoTextLayout(node) &&
    readBrowserTextRendering(node) !== undefined
  )
}

export function writePenMetadata(node: SceneNode) {
  if (!node.pluginData.length) return undefined
  if (node.type === 'FRAME') {
    const source = readBrowserSource(node)
    const order = readPluginData(node.pluginData, slideOrder)
    if (order !== undefined)
      return { type: PEN_SLIDE_METADATA_TYPE, order, ...(source ? { browserSource: source } : {}) }
    if (source) return { type: PEN_BROWSER_SOURCE_METADATA_TYPE, source }
  }
  if (node.type === 'TEXT') {
    const rendering = readBrowserTextRendering(node)
    if (rendering)
      return {
        type: PEN_BROWSER_TEXT_METADATA_TYPE,
        rendering,
        ...(canWriteBrowserTextNoWrap(node) ? { noWrap: true } : {})
      }
  }
  return readDOMEntry(node)
}

/** Leave unknown, malformed, or repeated plugin entries to the normal loss diagnostic. */
export function withoutWrittenBrowserMetadata(node: SceneNode) {
  if (!node.pluginData.length) return node.pluginData
  if (node.type === 'FRAME' && readBrowserSource(node))
    return node.pluginData.filter((entry) => !isBrowserSourceEntry(entry))
  if (node.type === 'TEXT' && readBrowserTextRendering(node))
    return node.pluginData.filter((entry) => !isPluginDataEntry(entry, browserTextRendering))
  if (readDOMEntry(node) && readPluginData(node.pluginData, slideOrder) === undefined)
    return node.pluginData.filter((entry) => !isDOMEntry(entry))
  return node.pluginData
}

function readBrowserSource(node: SceneNode) {
  const entries = node.pluginData.filter(isBrowserSourceEntry)
  if (entries.length !== 1) return undefined
  const parsed = v.safeParse(storedBrowserSourceSchema, entries[0].value)
  return parsed.success ? parsed.output : undefined
}

function readBrowserTextRendering(node: SceneNode) {
  const entries = node.pluginData.filter((entry) => isPluginDataEntry(entry, browserTextRendering))
  return entries.length === 1 ? browserTextRendering.decode(entries[0].value) : undefined
}
