import { documentAssetReader } from '@/app/document/io/assets'
import type { DocumentSourceIdentity } from '@/app/document/io/types'

import type { DocumentSaveFormat } from './format'
import type { SaveContext, VersionedFile } from './types'

export async function buildVersionedFile(
  context: SaveContext,
  format: DocumentSaveFormat,
  path?: string,
  destination?: DocumentSourceIdentity
): Promise<VersionedFile> {
  const token = await context.fileTokenForSave?.(destination)
  const version = context.version()
  const readExistingLinkedImage = format === 'pen' ? documentAssetReader(path) : undefined
  return {
    ...(await context.buildDocument(format, path, readExistingLinkedImage, token?.value)),
    adoptToken: token?.adopt,
    version,
    format
  }
}
