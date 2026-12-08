import * as v from 'valibot'

import type { IconOptions } from '@open-pencil/scene-graph/icons'

import { isDataURL, isDocumentAssetPath } from './images'
import { isLegacyStroke } from './paints'
import {
  penShaderEffectSchema,
  type PenDocument,
  type PenNode,
  type PenOverride,
  type PenPaint,
  type PenPaints,
  type PenShaderPaint,
  penShaderPaintSchema
} from './schema'
import { possibleValues } from './variables'

export { isDataURL, isDocumentAssetPath } from './images'

/**
 * The icon set each of pen.dev's libraries is drawn from: Iconify's for Lucide, Feather, and
 * Phosphor, which pen.dev draws at one weight, and Google's variable fonts for Material Symbols.
 */
const ICON_SETS: Partial<Record<string, string>> = {
  lucide: 'lucide',
  feather: 'feather',
  phosphor: 'ph',
  'Material Symbols Outlined': 'material-symbols-outlined',
  'Material Symbols Rounded': 'material-symbols-rounded',
  'Material Symbols Sharp': 'material-symbols-sharp'
}

/** The libraries pen.dev draws at an icon's `weight`: Material Symbols' variable fonts. */
const WEIGHTED_LIBRARIES = new Set([
  'Material Symbols Outlined',
  'Material Symbols Rounded',
  'Material Symbols Sharp'
])

/** The weight pen.dev draws Material Symbols at when an icon sets none. */
const MATERIAL_SYMBOLS_WEIGHT = 200

/** An icon's name in its set. */
export function iconName(library: string, icon: string): string | null {
  const set = ICON_SETS[library]
  return set ? `${set}:${icon}` : null
}

/** How an icon from `library` is drawn at `weight`: its font's weight axis, for Material Symbols. */
export function iconOptions(
  library: string,
  weight: number | undefined
): Record<string, number> | undefined {
  return WEIGHTED_LIBRARIES.has(library) ? { wght: weight ?? MATERIAL_SYMBOLS_WEIGHT } : undefined
}

interface PenIconFields {
  library: string
  icon: string
  weight?: number
}

/** The named drawing a .pen icon can reproduce without discarding font axes. */
export function iconFields(name: string, options?: IconOptions): PenIconFields | undefined {
  const separator = name.indexOf(':')
  const prefix = name.slice(0, separator)
  const icon = name.slice(separator + 1)
  const library = Object.entries(ICON_SETS).find(([, set]) => set === prefix)?.[0]
  if (!library || !icon) return undefined
  if (!WEIGHTED_LIBRARIES.has(library)) return options === undefined ? { library, icon } : undefined
  const weight = options?.wght
  if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 100 || weight > 700)
    return undefined
  // Pen stores weight only; its other font axes remain at these rendering defaults.
  const defaults: Record<string, number> = { opsz: 24, FILL: 0, GRAD: 0 }
  if (
    Object.entries(options ?? {}).some(
      ([axis, value]) => axis !== 'wght' && value !== defaults[axis]
    )
  )
    return undefined
  return { library, icon, weight }
}

/** An icon a document draws: its name in its set and how it is drawn there. */
export interface PenIconRequest {
  name: string
  options?: Record<string, number>
}

/** What a document draws from outside itself. */
export interface PenAssets {
  /** Every icon, each way it is drawn. */
  icons: PenIconRequest[]
  /** Images to load: files relative to the document, and data URLs. */
  images: string[]
  /** Image paints without a source the document reader can load. */
  unavailableImages: number
  /** Local GLSL files; a missing file retains its URL and any Brutal snapshot. */
  shaders: string[]
}

function paintList(paints: PenPaints | undefined): PenPaint[] {
  if (paints === undefined) return []
  return Array.isArray(paints) ? paints : [paints]
}

function paintFiles(
  paints: PenPaints | undefined,
  assets: Pick<Found, 'images' | 'unavailableImages' | 'shaders' | 'visitImage' | 'visitShader'>
) {
  for (const paint of paintList(paints)) {
    if (typeof paint === 'object' && paint.type === 'image') {
      if (typeof paint.url === 'string') {
        assets.visitImage?.(paint.url, (url) => {
          paint.url = url
        })
      }
      if (
        typeof paint.url === 'string' &&
        paint.url &&
        (isDocumentAssetPath(paint.url) || isDataURL(paint.url))
      ) {
        assets.images.add(paint.url)
      } else {
        assets.unavailableImages++
      }
    }
    if (typeof paint !== 'object' || paint.type !== 'shader') continue
    if (typeof paint.url === 'string' && paint.url && isDocumentAssetPath(paint.url))
      assets.shaders.add(paint.url)
    if (assets.visitShader && v.is(penShaderPaintSchema, paint)) assets.visitShader(paint)
  }
}

type VisitImage = (url: string, replaceURL: (url: string) => void) => void

interface Found {
  doc: PenDocument
  visitImage?: VisitImage
  visitShader?: (paint: PenShaderPaint) => void
  /** Requests by their name and options, so each is listed once. */
  icons: Map<string, PenIconRequest>
  images: Set<string>
  unavailableImages: number
  shaders: Set<string>
  libraries: Set<string>
  /** Icons an override names without its library, which comes from the layer it overrides. */
  bareIcons: Set<string>
  /** The weights icons are drawn at, for icons whose library an override leaves out. */
  weights: Set<number | undefined>
}

/**
 * Every weight a field can take, through the variables it names. A value that is no number, or a
 * variable without one, leaves the weight unset, as drawing reads it.
 */
function possibleWeights(weight: PenOverride['weight'], doc: PenDocument): (number | undefined)[] {
  if (weight === undefined) return [undefined]
  if (typeof weight === 'number') return [weight]
  const values = possibleValues(weight, doc).map((value) => {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : undefined
  })
  return values.length > 0 ? values : [undefined]
}

function addIcons(
  libraries: readonly string[],
  icons: readonly string[],
  weights: readonly (number | undefined)[],
  found: Found
) {
  for (const library of libraries) {
    for (const icon of icons) {
      // A variable without a name in some theme draws no icon there.
      const name = icon ? iconName(library, icon) : null
      if (!name) continue
      for (const weight of weights) {
        const options = iconOptions(library, weight)
        found.icons.set(`${name}\0${JSON.stringify(options ?? null)}`, { name, options })
      }
    }
  }
}

function collect(node: PenOverride, assets: Found) {
  if (node.icon && (node.type === 'icon' || node.type === undefined)) {
    const icons = possibleValues(node.icon, assets.doc)
    const weights = possibleWeights(node.weight, assets.doc)
    for (const weight of weights) assets.weights.add(weight)
    if (node.library) {
      const libraries = possibleValues(node.library, assets.doc)
      for (const library of libraries) assets.libraries.add(library)
      addIcons(libraries, icons, weights, assets)
    } else {
      for (const icon of icons) assets.bareIcons.add(icon)
    }
  }
  paintFiles(node.fill, assets)
  paintFiles(isLegacyStroke(node.stroke) ? node.stroke.fill : node.stroke, assets)
  const effects = Array.isArray(node.effect) ? node.effect : [node.effect]
  for (const effect of effects) {
    if (
      effect?.type === 'shader' &&
      v.is(penShaderEffectSchema, effect) &&
      effect.url &&
      isDocumentAssetPath(effect.url)
    )
      assets.shaders.add(effect.url)
  }
  for (const child of node.children ?? []) collect(child, assets)
  for (const override of Object.values(node.descendants ?? {})) collect(override, assets)
}

/**
 * The icons and the image files a document draws, so a host can load them before reading it. An
 * icon, library, or weight bound to a variable counts every value the variable has.
 */
export function penAssets(
  doc: PenDocument,
  visitImage?: VisitImage,
  visitShader?: Found['visitShader']
): PenAssets {
  const assets: Found = {
    doc,
    visitImage,
    visitShader,
    icons: new Map(),
    images: new Set(),
    unavailableImages: 0,
    shaders: new Set(),
    libraries: new Set(),
    bareIcons: new Set(),
    weights: new Set()
  }
  for (const node of doc.children) collect(node satisfies PenNode, assets)
  addIcons([...assets.libraries], [...assets.bareIcons], [...assets.weights], assets)
  return {
    icons: [...assets.icons.values()],
    images: [...assets.images],
    unavailableImages: assets.unavailableImages,
    shaders: [...assets.shaders]
  }
}
