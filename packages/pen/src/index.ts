export {
  iconName,
  iconOptions,
  isDataURL,
  isDocumentAssetPath,
  penAssets,
  type PenAssets,
  type PenIconRequest
} from './assets'
export {
  linkPenLibraries,
  penLibraryError,
  withPenLibraries,
  type PenLinkedLibraries
} from './libraries'
export type { PenIconSource } from './nodes'
export {
  assertPenCompatible,
  inspectPenCompatibility,
  PenImportError,
  type PenImportDiagnostic
} from './compatibility'
export {
  buildPenGraph,
  buildPenGraphInSlices,
  parsePenDocument,
  parsePenFile,
  readPenFile,
  type PenReadOptions
} from './read'
export {
  PEN_PAGED_VERSION,
  type PenDocument,
  type PenNode,
  type PenOverride,
  type PenPaint,
  type PenShaderPaint
} from './schema'

export { writePenDocument, writePenFile, PenExportError, type PenExportDiagnostic } from './write'
export { mapPenImagePaths } from './image-paths'
export { isLegacyStroke } from './paints'
