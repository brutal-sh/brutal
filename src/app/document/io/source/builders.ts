import { exportFigFile } from '@open-pencil/core/io/formats/fig'

import type { DocumentSaveFormat } from '@/app/document/io/save/format'
import type { DocumentSourceOptions } from '@/app/document/io/source/types'
import type { RecoverySnapshotData } from '@/app/document/recovery/types'

export function createSourceBuilders({ io, editor, state, getRenderer }: DocumentSourceOptions) {
  async function buildDocument(format: DocumentSaveFormat) {
    const renderer = getRenderer()
    const result = await io.writeDocument(
      format,
      editor.graph,
      { thumbnailPageId: state.currentPageId, documentName: state.documentName },
      { canvasKit: renderer?.ck, renderer: renderer ?? undefined }
    )
    return typeof result.data === 'string' ? new TextEncoder().encode(result.data) : result.data
  }

  async function buildRecoveryFigFile(): Promise<RecoverySnapshotData> {
    let layerIds: RecoverySnapshotData['layerIds']
    const figBytes = await exportFigFile(editor.graph, {
      pageId: state.currentPageId,
      documentName: state.documentName,
      preserveUnsetPageBackgrounds: true,
      onRecoveryLayerIds(ids) {
        layerIds = ids
      }
    })
    return { figBytes, layerIds }
  }

  return { buildDocument, buildRecoveryFigFile }
}
