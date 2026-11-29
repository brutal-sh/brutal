import { fromUint8Array, isValid, toUint8Array } from 'js-base64'
import * as v from 'valibot'

import { omitUnreferencedFigImages } from '@open-pencil/fig'
import { parsePenDocument } from '@open-pencil/pen'

import type { FigWriteOptions, IOContext, IOFormatAdapter } from '#core/io/types'
import { loadDocumentFonts } from '#core/text/font/document/load'

import { exportFigFile, parseFigFile } from './fig'
import { readPenDocumentGraph } from './pen/adapter'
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
    if (header.output.version !== VERSION) throw new Error('Unsupported Brutal document version.')
    const envelope = v.safeParse(documentSchema, header.output)
    if (!envelope.success) throw new Error('Invalid Brutal document archive.')
    const { buffer } = toUint8Array(envelope.output.archive)
    if (!(buffer instanceof ArrayBuffer)) throw new Error('Invalid Brutal document archive.')
    const graph = await parseFigFile(buffer, { populate: 'first-page' })
    await loadDocumentFonts(graph, input)
    return { graph, sourceFormat: 'brut' }
  },
  async writeDocument(graph, options?: FigWriteOptions, context?: IOContext) {
    const archive = await exportFigFile(graph, {
      ck: context?.canvasKit,
      renderer: context?.renderer,
      pageId: options?.thumbnailPageId,
      renderHeadlessThumbnail: options?.renderThumbnail,
      documentName: options?.documentName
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
