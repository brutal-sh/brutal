import type { SceneGraph } from '@open-pencil/scene-graph'
import { weightToStyle } from '@open-pencil/scene-graph/font-style'

import { getCanvasKit } from '#core/canvaskit'
import type { ReadDocumentInput } from '#core/io/types'
import { sfntFont } from '#core/text/font/woff2'
import { fontManager } from '#core/text/fonts'

import {
  documentFontDeclarations,
  documentFontKey,
  libraryFontDeclarations,
  readDocumentFontFile,
  setDocumentFonts,
  type DocumentFace
} from './index'

async function registerFace(bytes: Uint8Array, weight: number, italic: boolean) {
  const data = await sfntFont(new Uint8Array(bytes).buffer)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  const alias =
    'Brutal document font ' +
    Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')
  const style = weightToStyle(weight, italic)
  if (!fontManager.isStyleLoaded(alias, style)) {
    const ck = await getCanvasKit()
    const typeface = ck.Typeface.MakeFreeTypeFaceFromData(data)
    if (!typeface) return null
    typeface.delete()
    await fontManager.markLoaded(alias, style, data)
  }
  return alias
}

export async function loadDocumentFonts(
  graph: SceneGraph,
  input: Pick<ReadDocumentInput, 'readAsset'>
): Promise<void> {
  const entries = [
    ...documentFontDeclarations(graph).map((entry) => ({ entry, scope: undefined })),
    ...Object.entries(libraryFontDeclarations(graph)).flatMap(([scope, library]) =>
      library.map((entry) => ({ entry, scope }))
    )
  ]
  if (!entries.length) return

  const read: ReadDocumentInput['readAsset'] = async (path, options) =>
    (await input.readAsset?.(path, options)) ?? null
  const fonts = new Map<string, DocumentFace[]>()
  const files = new Map(
    Array.from(new Set(entries.map(({ entry }) => entry.url)), (url) => [
      url,
      readDocumentFontFile(read, url)
    ])
  )
  for (const { entry, scope } of entries) {
    const family = documentFontKey(entry.name, scope)
    const faces = fonts.get(family) ?? []
    fonts.set(family, faces)
    const file = await files.get(entry.url)
    if (!file) continue
    const range = Array.isArray(entry.weight) ? entry.weight : undefined
    const weight = range?.[0] ?? (typeof entry.weight === 'number' ? entry.weight : 400)
    const italic = entry.style === 'italic'
    const alias = await registerFace(file.bytes, weight, italic).catch(() => null)
    if (!alias) continue
    faces.push({ alias, weight, range, italic })
  }
  setDocumentFonts(graph, fonts)
}
