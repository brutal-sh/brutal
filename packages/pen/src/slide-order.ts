import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'

import { PEN_SLIDE_METADATA_TYPE, penSlideMetadataSchema } from './schema'

const { slideOrder } = OPEN_PENCIL_PLUGIN_DATA

export function readPenSlideMetadata(node: SceneNode, value: unknown) {
  if (node.type !== 'FRAME' || value === undefined) return
  const parsed = v.safeParse(penSlideMetadataSchema, value)
  if (parsed.success)
    node.pluginData = withPluginData(node.pluginData, slideOrder, parsed.output.order)
}

export function writePenSlideMetadata(node: SceneNode) {
  const order = readPluginData(node.pluginData, slideOrder)
  return order === undefined ? undefined : { type: PEN_SLIDE_METADATA_TYPE, order }
}
