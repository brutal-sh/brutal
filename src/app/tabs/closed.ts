import type { ViewportTransform } from '@open-pencil/core/geometry'

import { WRITABLE_DOCUMENT_NAME } from '@/app/document/io/names'
import type { EditorStore } from '@/app/editor/session'
import { isTauri } from '@/app/tauri/env'

export type DocumentView = ViewportTransform & {
  pageId: string
  singlePage: boolean
}

type ClosedDocument = { path: string; view: DocumentView }

const MAX_CLOSED_DOCUMENTS = 20
const closedDocuments: ClosedDocument[] = []
let reopening = false

export function forgetClosedDocument(path: string | null): void {
  const index = closedDocuments.findIndex((entry) => entry.path === path)
  if (index !== -1) closedDocuments.splice(index, 1)
}

/** Retain only the local file identity and view. A closed editor is always disposed. */
export function rememberClosedDocument(store: EditorStore): void {
  if (!isTauri() || store.getStorageBinding() || store.state.preparation) return
  const path = store.getDocumentFilePath()
  if (!path || !WRITABLE_DOCUMENT_NAME.test(path)) return

  const { currentPageId, panX, panY, zoom } = store.state
  forgetClosedDocument(path)
  closedDocuments.push({
    path,
    view: {
      pageId: currentPageId,
      panX,
      panY,
      zoom,
      singlePage: store.graph.getPages().length === 1
    }
  })
  if (closedDocuments.length > MAX_CLOSED_DOCUMENTS) closedDocuments.shift()
}

export async function reopenClosedDocument(
  open: (entry: ClosedDocument) => Promise<boolean>
): Promise<void> {
  const entry = closedDocuments.at(-1)
  if (reopening || !entry) return
  reopening = true
  try {
    if (!(await open(entry))) return
    const index = closedDocuments.indexOf(entry)
    if (index !== -1) closedDocuments.splice(index, 1)
  } finally {
    reopening = false
  }
}
