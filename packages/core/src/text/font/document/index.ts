import { isDocumentAssetPath } from '@open-pencil/pen'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { parseFontStyle } from '@open-pencil/scene-graph/font-style'
import { OPEN_PENCIL_PLUGIN_DATA, readPluginData } from '@open-pencil/scene-graph/plugin-data'

import type { ReadDocumentInput } from '#core/io/types'

export interface DocumentFace {
  alias: string
  weight: number
  range?: [number, number]
  italic: boolean
}

type FontScope = ReadonlyMap<string, readonly DocumentFace[]>
type TextFontInput = Pick<
  SceneNode,
  'fontFamily' | 'fontWeight' | 'italic' | 'styleRuns' | 'fontVariations'
> &
  Partial<Pick<SceneNode, 'pluginData'>>

const scopes = new WeakMap<SceneGraph, FontScope>()

export function documentFontDeclarations(graph: SceneGraph) {
  return (
    readPluginData(
      graph.getNode(graph.rootId)?.pluginData,
      OPEN_PENCIL_PLUGIN_DATA.documentFontDeclarations
    ) ?? []
  )
}

export function libraryFontDeclarations(graph: SceneGraph) {
  return (
    readPluginData(
      graph.getNode(graph.rootId)?.pluginData,
      OPEN_PENCIL_PLUGIN_DATA.penLibraryFontDeclarations
    ) ?? {}
  )
}

export function documentFontScope(node: TextFontInput): string | undefined {
  return readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.penLibraryFontScope) || undefined
}

export function documentFontKey(family: string, scope?: string): string {
  return scope ? `${scope}\0${family.toLowerCase()}` : family.toLowerCase()
}

export async function readDocumentFontFile(read: ReadDocumentInput['readAsset'], url: string) {
  if (!read) return null
  try {
    const path = decodeURIComponent(url)
    if (!isDocumentAssetPath(path)) return null
    const bytes = await read(path)
    if (!bytes || bytes.length < 12) return null
    const signature = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0)
    switch (signature) {
      case 0x00010000:
      case 0x74727565: // true
        return { extension: 'ttf', bytes }
      case 0x4f54544f: // OTTO
        return { extension: 'otf', bytes }
      case 0x774f4646: // wOFF
        return { extension: 'woff', bytes }
      case 0x774f4632: // wOF2
        return { extension: 'woff2', bytes }
      default:
        return null
    }
  } catch {
    return null
  }
}

export function setDocumentFonts(graph: SceneGraph, fonts: FontScope): void {
  scopes.set(graph, fonts)
}

export function copyDocumentFonts(source: SceneGraph, target: SceneGraph): void {
  const fonts = scopes.get(source)
  if (fonts) scopes.set(target, fonts)
}

function nearestFace(
  fonts: FontScope,
  family: string,
  weight: number,
  italic: boolean,
  scope?: string
): DocumentFace | undefined {
  let best: DocumentFace | undefined
  let bestDistance = Infinity
  for (const face of fonts.get(documentFontKey(family, scope)) ?? []) {
    const [min, max] = face.range ?? [face.weight, face.weight]
    const distance = Math.max(min - weight, weight - max, 0)
    const sameSlant = face.italic === italic
    if (
      !best ||
      (sameSlant && best.italic !== italic) ||
      (face.italic === best.italic && distance < bestDistance)
    ) {
      best = face
      bestDistance = distance
    }
  }
  return best
}

export function documentFontSource(
  graph: SceneGraph,
  family: string,
  style: string,
  scope?: string
) {
  const fonts = scopes.get(graph)
  if (!fonts?.has(documentFontKey(family, scope))) return undefined
  const { weight, italic } = parseFontStyle(style)
  return nearestFace(fonts, family, weight, italic, scope)?.alias ?? null
}

function drawingFace(
  face: DocumentFace,
  weight: number,
  variations: readonly SceneNode['fontVariations'][number][]
) {
  return {
    fontFamily: face.alias,
    fontWeight: face.weight,
    italic: face.italic,
    fontVariations:
      face.range && !variations.some((variation) => variation.axis === 'wght')
        ? [
            ...variations,
            { axis: 'wght', value: Math.max(face.range[0], Math.min(weight, face.range[1])) }
          ]
        : variations.slice()
  }
}

/** Resolve linked fonts only on the transient inputs to shaping and canvas drawing. */
export function resolveDocumentText<T extends TextFontInput>(
  graph: SceneGraph | null | undefined,
  node: T
): T {
  const fonts = graph && scopes.get(graph)
  if (!fonts) return node
  const scope = documentFontScope(node)
  const base = nearestFace(fonts, node.fontFamily, node.fontWeight, node.italic, scope)
  const styleRuns = node.styleRuns.map((run) => {
    const { style } = run
    const family = style.fontFamily ?? node.fontFamily
    const weight = style.fontWeight ?? node.fontWeight
    const italic = style.italic ?? node.italic
    const face = nearestFace(fonts, family, weight, italic, scope)
    return face
      ? {
          ...run,
          style: {
            ...style,
            ...drawingFace(face, weight, style.fontVariations ?? node.fontVariations)
          }
        }
      : run
  })
  if (!base && styleRuns.every((run, index) => run === node.styleRuns[index])) return node
  return {
    ...node,
    ...(base ? drawingFace(base, node.fontWeight, node.fontVariations) : {}),
    styleRuns
  }
}
