import { figThumbnailPageId, populateFigPage } from '@open-pencil/core/io/formats/fig'
import { computeAllLayouts } from '@open-pencil/core/layout'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { readFigDocument } from '@/app/document/io/fig'
import { applyImportedDocument } from '@/app/document/io/imported-document'
import type { EditorPreparationHandle as DocumentLoadSession } from '@/app/editor/preparation/types'
import type { EditorStore } from '@/app/editor/session'
import type { DocumentView } from '@/app/tabs/closed'

export async function readFigForTab(
  file: File,
  signal?: AbortSignal,
  recoveryLayerIds?: ReadonlyArray<readonly [string, string]>
): Promise<SceneGraph> {
  const imported = await readFigDocument(file, signal, recoveryLayerIds)
  const firstPageId = imported.getPages()[0]?.id
  const layOut = (pageId: string) =>
    imported.applyDerivedLayoutDuring(() => computeAllLayouts(imported, pageId))
  if (firstPageId) layOut(firstPageId)
  const thumbnailPageId = figThumbnailPageId(imported.getPages())
  if (thumbnailPageId && thumbnailPageId !== firstPageId) {
    populateFigPage(imported, thumbnailPageId)
    layOut(thumbnailPageId)
  }
  return imported
}

export async function showImportedGraph(
  store: EditorStore,
  graph: SceneGraph,
  prepare?: () => void | Promise<void>,
  load?: DocumentLoadSession,
  view?: DocumentView
): Promise<void> {
  load?.update({ phase: 'materializing', detail: store.state.documentName })
  await applyImportedDocument(store, graph, load)
  throwIfAborted(load)
  await prepare?.()
  throwIfAborted(load)
  const pages = store.graph.getPages()
  const restoredPage = view
    ? (pages.find((page) => page.id === view.pageId) ??
      (view.singlePage && pages.length === 1 ? pages[0] : undefined))
    : undefined
  const page = restoredPage ?? pages.at(0)
  load?.update({ phase: 'populating-page', detail: page?.name ?? null })
  await store.switchPage(page?.id ?? store.graph.rootId, {
    preparation: load,
    fitToViewport: !restoredPage,
    viewport: restoredPage ? view : undefined
  })
  throwIfAborted(load)
}

function throwIfAborted(load?: DocumentLoadSession) {
  load?.signal.throwIfAborted()
}

/** A `.fig` file named after its document, holding a copy of the bytes. */
export function figFile(bytes: Uint8Array, name: string): File {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return new File([copy.buffer], `${name}.fig`, { type: 'application/octet-stream' })
}

/**
 * Reads a `.fig` file's bytes as a tab opens them, laid out and ready to show, for an editor of
 * its own such as an earlier version's preview.
 */
export function readFigBytes(
  bytes: Uint8Array,
  name: string,
  signal?: AbortSignal,
  recoveryLayerIds?: ReadonlyArray<readonly [string, string]>
): Promise<SceneGraph> {
  return readFigForTab(figFile(bytes, name), signal, recoveryLayerIds)
}
