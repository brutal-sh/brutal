import type { DocumentSaveFormat } from './format'
import type { SaveContext, VersionedFile } from './types'

export async function buildVersionedFile(
  context: SaveContext,
  format: DocumentSaveFormat
): Promise<VersionedFile> {
  const version = context.version()
  return { data: await context.buildDocument(format), version, format }
}
