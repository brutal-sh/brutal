import * as v from 'valibot'

import { PEN_PAGED_VERSION, currentPenProjectionSchema, type PenDocument } from '../schema'
import { pointerKey, type DiagnosticReporter } from './diagnostics'

/** These releases alter Note reusability and browser URLs. Other known shapes keep their encoding. */
export function isCurrentPenVersion(version: string | undefined): boolean {
  return (
    version === '2.23' || version === '2.24' || version === '2.25' || version === PEN_PAGED_VERSION
  )
}

function inspectFields(
  input: unknown,
  known: unknown,
  path: string,
  add: DiagnosticReporter
): void {
  if (!input || typeof input !== 'object' || !known || typeof known !== 'object') return
  for (const [key, value] of Object.entries(input)) {
    const at = `${path}/${pointerKey(key)}`
    if (!Object.hasOwn(known, key)) {
      add('unsupported-field', at, `The editor cannot preserve .pen property ${key}.`)
    } else {
      inspectFields(value, Reflect.get(known, key), at, add)
    }
  }
}

/** The legacy reader is permissive; newer files cannot opt unknown fields into a lossy save. */
export function inspectCurrentFields(doc: PenDocument, add: DiagnosticReporter): void {
  const known = v.safeParse(currentPenProjectionSchema, doc)
  if (known.success) {
    inspectFields(doc, known.output, '', add)
  } else {
    for (const issue of known.issues) {
      const path = issue.path?.map((item) => pointerKey(String(item.key))).join('/')
      add('unsupported-field', '/' + (path ?? ''), issue.message)
    }
  }
}
