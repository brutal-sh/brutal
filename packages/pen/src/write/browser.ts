import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'
import {
  contentPluginData,
  hasPluginData,
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withoutPluginData
} from '@open-pencil/scene-graph/plugin-data'

import { pointerKey } from '../compatibility/diagnostics'
import { penBrowserSchema, type PenNode } from '../schema'
import { nodeDiagnostics, type PenExportDiagnostic } from './diagnostics'

const browserUrl = OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl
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
  return hasPluginData(node.pluginData, browserUrl)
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
  const otherPluginData = withoutPluginData(node.pluginData, [browserUrl])
  if (contentPluginData(otherPluginData).length)
    add('/pluginData', 'Browser layers cannot store other plugin content.')
  diagnostics.push(
    ...nodeDiagnostics({ ...node, pluginData: [] }, path, false, undefined, BROWSER_WRITTEN)
  )

  const result = {
    type: 'browser',
    id: node.id,
    name: node.name === 'Browser' ? undefined : node.name,
    x: node.x,
    y: node.y,
    width: node.width,
    height: node.height,
    url: readPluginData(node.pluginData, browserUrl)
  }
  const parsed = v.safeParse(penBrowserSchema, result)
  if (!parsed.success)
    for (const issue of parsed.issues) {
      const fieldPath = issue.path?.map((item) => pointerKey(String(item.key))).join('/')
      add(fieldPath ? `/${fieldPath}` : '', issue.message)
    }
  return result
}
