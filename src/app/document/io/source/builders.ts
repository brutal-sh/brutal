import { platform } from '@tauri-apps/plugin-os'

import { captureRecoveryGraph, type ReadDocumentInput } from '@open-pencil/core/io'
import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { requiresPenInstanceEncoding } from '@open-pencil/fig/node-change'

import type { DocumentSaveFormat } from '@/app/document/io/save/format'
import type { BuiltDocument } from '@/app/document/io/save/types'
import type { DocumentSourceOptions } from '@/app/document/io/source/types'
import type { RecoverySnapshotData } from '@/app/document/recovery/types'
import { isTauri } from '@/app/tauri/env'

export function createSourceBuilders({ io, editor, state, getRenderer }: DocumentSourceOptions) {
  async function buildDocument(
    format: DocumentSaveFormat,
    path?: string,
    readExistingLinkedImage?: ReadDocumentInput['readAsset'],
    fileToken?: string
  ): Promise<BuiltDocument> {
    const renderer = getRenderer()
    const externalImages = format === 'pen' && path && isTauri() && platform() === 'macos'
    const result = await io.writeDocument(
      format,
      editor.graph,
      {
        fileToken,
        thumbnailPageId: state.currentPageId,
        documentName: state.documentName,
        imageAssets: externalImages ? 'external' : undefined,
        readExistingLinkedImage: externalImages ? readExistingLinkedImage : undefined
      },
      { canvasKit: renderer?.ck, renderer: renderer ?? undefined }
    )
    const data =
      typeof result.data === 'string' ? new TextEncoder().encode(result.data) : result.data
    return { data, assets: result.assets }
  }

  async function buildRecoverySnapshot(): Promise<RecoverySnapshotData> {
    for (const node of editor.graph.nodes.values())
      if (requiresPenInstanceEncoding(node)) return { graph: captureRecoveryGraph(editor.graph) }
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

  return { buildDocument, buildRecoverySnapshot }
}
