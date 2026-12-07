import { documentAssetReader } from '@/app/document/io/assets'

import type { DocumentSaveFormat } from './format'
import type { SaveContext, VersionedFile } from './types'

export async function buildVersionedFile(
  context: SaveContext,
  format: DocumentSaveFormat,
  path?: string
): Promise<VersionedFile> {
  const version = context.version()
  const readExistingLinkedImage = format === 'pen' ? documentAssetReader(path) : undefined
  return {
    ...(await context.buildDocument(format, path, readExistingLinkedImage)),
    version,
    format
  }
}
