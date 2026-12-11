import type { SceneGraph } from '@open-pencil/scene-graph'
import { assertScriptOutputs } from '@open-pencil/scene-graph/scripts'

import { writeWithFileToken } from './file-token'
import type { ExportRequest, IOContext, IOFormatAdapter, ReadDocumentInput } from './types'

export class IORegistry {
  constructor(private readonly adapters: readonly IOFormatAdapter[]) {}

  listFormats(): readonly IOFormatAdapter[] {
    return this.adapters
  }

  getFormat(id: string): IOFormatAdapter | null {
    return this.adapters.find((adapter) => adapter.id === id) ?? null
  }

  listReadableFormats(): IOFormatAdapter[] {
    return this.adapters.filter((adapter) => adapter.support.readDocument)
  }

  listWritableFormats(): IOFormatAdapter[] {
    return this.adapters.filter((adapter) => adapter.support.writeDocument)
  }

  listExportFormats(scope: ExportRequest['target']['scope']): IOFormatAdapter[] {
    return this.adapters.filter((adapter) => {
      switch (scope) {
        case 'document':
          return !!adapter.support.exportDocument
        case 'page':
          return !!adapter.support.exportPage
        case 'selection':
          return !!adapter.support.exportSelection
        case 'node':
          return !!adapter.support.exportNode
        default:
          return false
      }
    })
  }

  findReader(fileName: string, mimeType?: string): IOFormatAdapter | null {
    return (
      this.adapters.find((adapter) => {
        if (!adapter.support.readDocument) return false
        if (adapter.matchesFile) return adapter.matchesFile(fileName, mimeType)
        const lower = fileName.toLowerCase()
        return adapter.extensions.some((ext) => lower.endsWith(`.${ext}`))
      }) ?? null
    )
  }

  async readDocument(input: ReadDocumentInput, context?: IOContext) {
    const reader = this.findReader(input.name ?? '', input.mimeType)
    if (!reader?.readDocument) {
      throw new Error(`Unsupported document format: ${input.name ?? 'unknown'}`)
    }
    return reader.readDocument(input, context)
  }

  async writeDocument(formatId: string, graph: SceneGraph, options?: unknown, context?: IOContext) {
    const adapter = this.getFormat(formatId)
    if (!adapter?.writeDocument) {
      throw new Error(`Format does not support writeDocument: ${formatId}`)
    }
    const write = adapter.writeDocument.bind(adapter)
    if (
      options &&
      typeof options === 'object' &&
      'fileToken' in options &&
      typeof options.fileToken === 'string'
    )
      return writeWithFileToken(graph, formatId, options.fileToken, (copy) =>
        write(copy, options, context)
      )
    return write(graph, options, context)
  }

  async exportContent(
    formatId: string,
    request: ExportRequest,
    options?: unknown,
    context?: IOContext
  ) {
    const adapter = this.getFormat(formatId)
    if (!adapter?.exportContent) {
      throw new Error(`Format does not support exportContent: ${formatId}`)
    }
    if (formatId !== 'pen' && formatId !== 'fig') {
      const target = request.target
      let ids = [request.graph.rootId]
      if (target.scope === 'selection') ids = target.nodeIds
      else if (target.scope === 'node') ids = [target.nodeId]
      else if (target.scope === 'page') ids = [target.pageId]
      assertScriptOutputs(request.graph, ids)
    }
    return adapter.exportContent(request, options, context)
  }
}
