import { isValid, toUint8Array } from 'js-base64'
import * as v from 'valibot'

import { isDataURL, parsePenDocument, penAssets } from '@open-pencil/pen'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { scriptOfNode } from '@open-pencil/scene-graph/scripts'

import { readPenDocumentGraph } from '#core/io/formats/pen/adapter'
import type { IOContext } from '#core/io/types'

const marker = /<span\b[^<>]*?\sdata-pen-node-clipboard(?=\s|=|>)/i
const encodedNodes = /<span\b[^<>]*?\sdata-pen-node-clipboard\s*=\s*(?:"([^"]*)"|'([^']*)')/i
const MAX_CLIPBOARD_HTML = 16 * 1024 * 1024
const externalFilesMessage =
  'These Pen layers reference files that are not on the clipboard. Open the original .pen file to import them.'

const remoteDataSchema = v.object({
  nodes: v.pipe(v.array(v.unknown()), v.minLength(1)),
  themes: v.optional(v.unknown()),
  variables: v.optional(v.unknown())
})
const penClipboardSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({ remoteData: remoteDataSchema })
)

export function hasPenClipboardHTML(html: string): boolean {
  return marker.test(html)
}

export class PenClipboardError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'PenClipboardError'
  }
}

/** Decode only the copied layers. Source paths in a clipboard payload provide no file access. */
export async function readPenClipboard(html: string, context: IOContext): Promise<SceneGraph> {
  if (html.length > MAX_CLIPBOARD_HTML)
    throw new PenClipboardError(
      'This Pen selection is too large to paste. Copy fewer layers or open the .pen file.'
    )
  try {
    const match = encodedNodes.exec(html)
    const encoded = match?.[1] ?? match?.[2]
    if (!encoded || !isValid(encoded)) throw new Error('Missing Pen clipboard data')
    const text = new TextDecoder('utf-8', { fatal: true }).decode(toUint8Array(encoded))
    const payload = v.safeParse(penClipboardSchema, text)
    if (!payload.success) throw new Error('Invalid Pen clipboard data', { cause: payload.issues })
    const { remoteData } = payload.output
    const pen = parsePenDocument(
      JSON.stringify({
        children: remoteData.nodes,
        themes: remoteData.themes,
        variables: remoteData.variables
      })
    )
    const assets = penAssets(pen)
    if (assets.images.some((url) => !isDataURL(url)) || assets.shaders.length)
      throw new PenClipboardError(externalFilesMessage)
    const graph = await readPenDocumentGraph(pen, {}, context)
    // The editor can load script sources when layers are inserted into an open document.
    for (const node of graph.getAllNodes())
      if (scriptOfNode(node)?.uri) throw new PenClipboardError(externalFilesMessage)
    return graph
  } catch (error) {
    if (error instanceof PenClipboardError) throw error
    throw new PenClipboardError(
      'Could not paste these Pen layers. Copy them again in Pen, or open the original .pen file in Brutal.',
      { cause: error }
    )
  }
}
