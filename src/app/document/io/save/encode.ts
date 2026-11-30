import type { DocumentSaveFormat } from './format'
import type { SaveContext, VersionedFile } from './types'

export async function buildVersionedFile(
  context: SaveContext,
  format: DocumentSaveFormat,
  path?: string
): Promise<VersionedFile> {
  const version = context.version()
  return { ...(await context.buildDocument(format, path)), version, format }
}
