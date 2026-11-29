import type { Variable, VariableValue } from '@open-pencil/scene-graph'
import { colorToHex8 } from '@open-pencil/scene-graph/color'

import type { PenDocument, PenOverride, PenVariableScalar } from './schema'

type Theme = Record<string, string>
export type PenLibraryVariables = Pick<PenDocument, 'themes' | 'variables'> & { alias: string }

const BINDABLE = new Set([
  'width',
  'height',
  'enabled',
  'opacity',
  'flipX',
  'flipY',
  'rotation',
  'fill',
  'stroke',
  'strokeWidth',
  'cornerRadius',
  'gap',
  'padding',
  'clip',
  'innerRadius',
  'startAngle',
  'sweepAngle',
  'polygonCount',
  'color',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'letterSpacing',
  'lineHeight',
  'underline',
  'strikethrough',
  'library',
  'icon',
  'weight',
  'effect',
  'inputs'
])
const NESTED_VALUES = new Set([
  'fill',
  'width',
  'top',
  'right',
  'bottom',
  'left',
  'color',
  'colors',
  'stops',
  'opacity',
  'enabled',
  'radius',
  'blur',
  'spread',
  'offset',
  'x',
  'y'
])

const qualified = (alias: string, name: string) => `${alias}:${name}`
function qualifyValue<T>(alias: string, value: T): T | string {
  if (typeof value !== 'string' || !value.startsWith('$') || value.length < 2) return value
  return `$${qualified(alias, value.slice(1))}`
}

function qualifyTheme(alias: string, theme: Theme): Theme {
  return Object.fromEntries(
    Object.entries(theme).map(([key, value]) => [qualified(alias, key), value])
  )
}

function qualifyBinding(alias: string, value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item: unknown) => qualifyBinding(alias, item))
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        NESTED_VALUES.has(key) ? qualifyBinding(alias, item) : item
      ])
    )
  return qualifyValue(alias, value)
}

/** Scope the properties that Pen resolves as variables. Literal content, IDs and URLs stay intact. */
export function qualifyLibraryProperties<T extends PenOverride>(alias: string, node: T): T {
  const fields = { ...node }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'theme' && node.theme) fields.theme = qualifyTheme(alias, node.theme)
    else if (BINDABLE.has(key)) Object.assign(fields, { [key]: qualifyBinding(alias, value) })
  }
  return fields
}

export function qualifyLibraryVariables(alias: string, source: PenDocument): PenLibraryVariables {
  return {
    alias,
    themes: Object.fromEntries(
      Object.entries(source.themes ?? {}).map(([key, values]) => [qualified(alias, key), values])
    ),
    variables: Object.fromEntries(
      Object.entries(source.variables ?? {}).map(([key, variable]) => [
        qualified(alias, key),
        {
          type: variable.type,
          value: Array.isArray(variable.value)
            ? variable.value.map((entry) => ({
                value: qualifyValue(alias, entry.value),
                theme: entry.theme && qualifyTheme(alias, entry.theme)
              }))
            : qualifyValue(alias, variable.value)
        }
      ])
    )
  }
}

/** Stable across native archive ID remapping. */
export function libraryVariableValue(
  value: VariableValue | undefined,
  lookup: (id: string) => Variable | undefined
): PenVariableScalar | undefined {
  if (typeof value === 'number') return Math.fround(value)
  if (typeof value !== 'object') return value
  if ('r' in value) return colorToHex8(value)
  if (!('aliasId' in value)) return undefined
  const target = lookup(value.aliasId)
  return target && `$${target.name}`
}
