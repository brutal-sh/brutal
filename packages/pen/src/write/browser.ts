import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'
import {
  contentPluginData,
  hasPluginData,
  isPluginDataEntry,
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withoutPluginData
} from '@open-pencil/scene-graph/plugin-data'

import { pointerKey } from '../compatibility/diagnostics'
import { penBrowserSchema, type PenNode } from '../schema'
import { nodeDiagnostics, type PenExportDiagnostic } from './diagnostics'

const browserURL = OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl
const browserViewport = OPEN_PENCIL_PLUGIN_DATA.canvasBrowserViewport
const BROWSER_WRITTEN = new Set<keyof SceneNode>([
  'id',
  'type',
  'name',
  'parentId',
  'x',
  'y',
  'width',
  'height',
  'pluginData'
])

export function hasCanvasBrowser(node: SceneNode): boolean {
  return hasPluginData(node.pluginData, browserURL)
}

export function writeBrowser(
  node: SceneNode,
  path: string,
  topLevel: boolean,
  diagnostics: PenExportDiagnostic[]
): PenNode {
  const add = (fieldPath: string, message: string) =>
    diagnostics.push({ nodeId: node.id, path: `${path}${fieldPath}`, message })
  if (!topLevel || node.type !== 'FRAME')
    add('/type', 'A Browser layer must be a frame directly on a visible page.')
  const viewport = readPluginData(node.pluginData, browserViewport)
  const entries = node.pluginData.filter((entry) => isPluginDataEntry(entry, browserViewport))
  if (entries.length > 1 || (entries.length && !viewport))
    add('/pluginData', 'Browser viewport data is invalid or duplicated.')
  const otherPluginData = withoutPluginData(node.pluginData, [browserURL, browserViewport])
  if (contentPluginData(otherPluginData).length)
    add('/pluginData', 'Browser layers cannot store other plugin content.')
  diagnostics.push(
    ...nodeDiagnostics({ ...node, pluginData: [] }, path, false, undefined, BROWSER_WRITTEN)
  )

  const result = {
    ...viewport,
    type: 'browser',
    id: node.id,
    name: node.name === 'Browser' ? undefined : node.name,
    x: node.x,
    y: node.y,
    width: node.width,
    height: node.height,
    url: readPluginData(node.pluginData, browserURL)
  }
  const parsed = v.safeParse(penBrowserSchema, result)
  if (!parsed.success)
    for (const issue of parsed.issues) {
      const fieldPath = issue.path?.map((item) => pointerKey(String(item.key))).join('/')
      add(fieldPath ? `/${fieldPath}` : '', issue.message)
    }
  return result
}
