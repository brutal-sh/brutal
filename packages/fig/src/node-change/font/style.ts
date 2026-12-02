import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { FONT_WEIGHT_NAMES, styleToWeight } from '@open-pencil/scene-graph/font-style'
import { OPEN_PENCIL_PLUGIN_DATA } from '@open-pencil/scene-graph/plugin-data'

import { readNodeChangePluginData } from '../plugin-data'

export function weightToFigmaStyle(weight: number, italic = false): string {
  const rounded = Math.round(weight / 100) * 100
  const label = FONT_WEIGHT_NAMES[rounded] ?? 'Regular'
  return italic ? `${label} Italic` : label
}

/** Keep the named face for other readers and record the exact weight when the names round it. */
export function exactFontWeightForSave(
  weight: number,
  fontName: { family: string; style: string }
) {
  if (
    weight === styleToWeight(fontName.style) ||
    !Number.isFinite(weight) ||
    weight < 1 ||
    weight > 1000
  ) {
    return undefined
  }
  return { family: fontName.family, style: fontName.style, weight }
}

export function readFontWeight(record: Pick<NodeChange, 'fontName' | 'pluginData'>): number {
  const font = record.fontName
  const exact = readNodeChangePluginData(record, OPEN_PENCIL_PLUGIN_DATA.exactFontWeight)
  // An edit in another editor can replace the named face without updating our metadata.
  if (exact && exact.family === font?.family && exact.style === font.style) return exact.weight
  return styleToWeight(font?.style)
}
