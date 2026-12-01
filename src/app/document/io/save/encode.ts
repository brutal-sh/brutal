import type { ReadDocumentInput } from '@open-pencil/core/io'

import type { DocumentSaveFormat } from './format'
import type { SaveContext, VersionedFile } from './types'

export async function buildVersionedFile(
  context: SaveContext,
  format: DocumentSaveFormat,
  path?: string,
  readExistingLinkedImage?: ReadDocumentInput['readAsset']
): Promise<VersionedFile> {
  const version = context.version()
  return {
    ...(await context.buildDocument(format, path, readExistingLinkedImage)),
    version,
    format
  }
}
