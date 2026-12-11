import type { EditorState } from '@open-pencil/core'
import type { ExportAsset, ReadDocumentInput } from '@open-pencil/core/io'

import type { createNativeSource } from '@/app/document/io/source/native'
import type { DocumentSourceAccess, DocumentSourceIdentity } from '@/app/document/io/types'
import type { createDocumentWriter } from '@/app/document/io/write'

import type { DocumentSaveFormat } from './format'

export type SaveActionsOptions = Omit<DocumentSourceAccess, 'getSavedVersion'> & {
  state: EditorState & { documentName: string }
  getSourceIdentity?: () => DocumentSourceIdentity
  version: () => number
  fileTokenForSave?: (
    destination?: DocumentSourceIdentity
  ) => Promise<{ value: string; adopt: () => void } | undefined>
  buildDocument: (
    format: DocumentSaveFormat,
    path?: string,
    readExistingLinkedImage?: ReadDocumentInput['readAsset'],
    fileToken?: string
  ) => BuiltDocument | Promise<BuiltDocument>
  startWatchingFile: () => void
  nativeSource?: ReturnType<typeof createNativeSource>
  onWriteSuccess?: (version: number) => void | Promise<void>
  onDownloadSuccess?: (version: number) => void | Promise<void>
}

export type SaveContext = SaveActionsOptions & {
  writeFile: ReturnType<typeof createDocumentWriter>
}

export interface BuiltDocument {
  data: Uint8Array
  assets?: ExportAsset[]
}

export interface VersionedFile extends BuiltDocument {
  adoptToken?: () => void
  version: number
  format: DocumentSaveFormat
}
