import { isEqual, omit } from 'es-toolkit'
import { fromUint8Array, isValid, toUint8Array } from 'js-base64'
import * as v from 'valibot'

import { omitUnreferencedFigImages } from '@open-pencil/fig'
import { requiresPenInstanceEncoding } from '@open-pencil/fig/node-change'
import { parsePenDocument, PenExportError } from '@open-pencil/pen'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { CANVAS_BG_COLOR } from '#core/constants'
import type { FigWriteOptions, IOContext, IOFormatAdapter } from '#core/io/types'
import { cloneSceneGraphForFigExport } from '#core/kiwi/fig/parse/transfer'
import { hasPendingReaderPages, populateReaderExport } from '#core/kiwi/fig/session/document-state'
import { loadDocumentFonts } from '#core/text/font/document/load'

import { readNativeScene, writeNativeScene } from './brut/scene'
import { nativeSceneVersion } from './brut/schema'
import { exportFigFile, parseFigFile } from './fig'
import { penExportResult, readPenDocumentGraph } from './pen/adapter'
import { lowerExt } from './shared'

const FORMAT = 'brutal'
const VERSION = 1
const MIME = 'application/json'

const headerSchema = v.pipe(v.string(), v.parseJson(), v.looseObject({ format: v.literal(FORMAT) }))
const documentSchema = v.strictObject({
  format: v.literal(FORMAT),
  version: v.literal(VERSION),
  archive: v.pipe(
    v.string(),
    v.nonEmpty(),
    v.check((value) => isValid(value))
  )
})

const legacyDefaultBackground = {
  r: Math.fround(CANVAS_BG_COLOR.r),
  g: Math.fround(CANVAS_BG_COLOR.g),
  b: Math.fround(CANVAS_BG_COLOR.b),
  a: Math.fround(CANVAS_BG_COLOR.a)
}

/** Earlier native saves inserted the FIG default as a color without any authored paints. */
function restoreInheritedBackgrounds(graph: SceneGraph): void {
  for (const page of graph.getPages()) {
    const fig = page.source.fig
    const { backgroundColor, backgroundPaints } = fig.rawNodeFields
    if (backgroundPaints !== undefined || !isEqual(backgroundColor, legacyDefaultBackground))
      continue
    graph.updateNode(page.id, {
      source: {
        ...page.source,
        fig: { ...fig, rawNodeFields: omit(fig.rawNodeFields, ['backgroundColor']) }
      }
    })
  }
}

export const brutFormat: IOFormatAdapter<'brut'> = {
  id: 'brut',
  label: 'Brutal Document',
  role: 'native-document',
  category: 'document',
  extensions: ['brut'],
  mimeTypes: [MIME],
  support: { readDocument: true, writeDocument: true },
  matchesFile: (fileName) => lowerExt(fileName) === 'brut',
  async readDocument(input, context) {
    const source = new TextDecoder().decode(input.data)
    const header = v.safeParse(headerSchema, source)
    if (!header.success) {
      const graph = await readPenDocumentGraph(parsePenDocument(source), input, context)
      return { graph, sourceFormat: 'brut' }
    }
    if (header.output.version === nativeSceneVersion) {
      const graph = readNativeScene(header.output)
      await loadDocumentFonts(graph, input)
      return { graph, sourceFormat: 'brut' }
    }
    if (header.output.version !== VERSION) throw new Error('Unsupported Brutal document version.')
    const envelope = v.safeParse(documentSchema, header.output)
    if (!envelope.success) throw new Error('Invalid Brutal document archive.')
    const { buffer } = toUint8Array(envelope.output.archive)
    if (!(buffer instanceof ArrayBuffer)) throw new Error('Invalid Brutal document archive.')
    const graph = await parseFigFile(buffer, { populate: 'first-page' })
    restoreInheritedBackgrounds(graph)
    await loadDocumentFonts(graph, input)
    return { graph, sourceFormat: 'brut' }
  },
  async writeDocument(graph, options?: FigWriteOptions, context?: IOContext) {
    // `.brut` already accepts Pen JSON for instance structures Figma archives cannot encode.
    for (const node of graph.nodes.values()) {
      if (requiresPenInstanceEncoding(node)) {
        const source = hasPendingReaderPages(graph) ? cloneSceneGraphForFigExport(graph) : graph
        if (source !== graph) populateReaderExport(graph, source)
        try {
          const pen = await penExportResult(source, undefined, 'brut')
          return { ...pen, format: 'brut', extension: 'brut' }
        } catch (error) {
          if (!(error instanceof PenExportError)) throw error
          return {
            format: 'brut',
            mimeType: MIME,
            extension: 'brut',
            data: writeNativeScene(source),
            encoding: 'utf8'
          }
        }
      }
    }
    const archive = await exportFigFile(graph, {
      ck: context?.canvasKit,
      renderer: context?.renderer,
      pageId: options?.thumbnailPageId,
      renderHeadlessThumbnail: options?.renderThumbnail,
      documentName: options?.documentName,
      preserveUnsetPageBackgrounds: true
    })
    const savedArchive = await omitUnreferencedFigImages(archive)
    return {
      format: 'brut',
      mimeType: MIME,
      extension: 'brut',
      data: JSON.stringify({
        format: FORMAT,
        version: VERSION,
        archive: fromUint8Array(savedArchive)
      }),
      encoding: 'utf8'
    }
  }
}
