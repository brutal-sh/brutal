import { uniq } from 'es-toolkit'
import * as v from 'valibot'

import { MAX_REFERENCED_NODES } from '@/app/ai/chat/context'

import { findReferences } from './link'

const browserShareMetadataSchema = v.object({
  sharedBrowserIds: v.pipe(v.array(v.string()), v.maxLength(MAX_REFERENCED_NODES))
})

/** Only explicit browser references in the user-authored text grant live page access. */
export function browserShareMetadata(text: string) {
  const sharedBrowserIds = uniq(
    findReferences(text).flatMap(({ reference }) =>
      reference.kind === 'browser' ? [reference.id] : []
    )
  ).slice(0, MAX_REFERENCED_NODES)
  return sharedBrowserIds.length > 0 ? { sharedBrowserIds } : undefined
}

export function sharedBrowserIds(metadata: unknown): readonly string[] {
  const parsed = v.safeParse(browserShareMetadataSchema, metadata)
  return parsed.success ? parsed.output.sharedBrowserIds : []
}
