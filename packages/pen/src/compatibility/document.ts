import { parseDocumentFontDeclarations } from '@open-pencil/scene-graph/plugin-data'

import type { PenDocument } from '../schema'
import { isCurrentPenVersion } from './current'
import { pointerKey, type DiagnosticReporter } from './diagnostics'

function inspectVersion(version: string | undefined, add: DiagnosticReporter): void {
  if (version !== undefined) {
    const parts = /^(\d+)(?:\.(\d+))?$/.exec(version)
    const major = Number(parts?.[1])
    const minor = Number(parts?.[2] ?? 0)
    if (!parts || major > 2 || (major === 2 && minor > 22)) {
      add(
        'unsupported-version',
        '/version',
        `Schema ${version} is not supported; the reader recognizes versions through 2.26.`
      )
    }
  }
}

export function inspectDocument(doc: PenDocument, add: DiagnosticReporter): void {
  if (!isCurrentPenVersion(doc.version)) inspectVersion(doc.version, add)
  for (const alias of Object.keys(doc.imports ?? {})) {
    add(
      'unsupported-import',
      `/imports/${pointerKey(alias)}`,
      'Imported .pen libraries are not resolved.'
    )
  }
  if (doc.fonts !== undefined && !parseDocumentFontDeclarations(doc.fonts).success) {
    add('unsupported-font', '/fonts', 'Custom font file declarations are invalid or unsupported.')
  }
}
