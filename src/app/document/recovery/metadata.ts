import * as v from 'valibot'

import { recoveryFileSourceSchema, recoveryLayerIdsSchema } from '@/app/document/recovery/schema'
import type {
  RecoveryFileSource,
  RecoveryLayerIds,
  RecoverySnapshotInput,
  RecoverySnapshotMeta
} from '@/app/document/recovery/types'

export class RecoverySourceValidationError extends Error {
  override name = 'RecoverySourceValidationError'
}

export function parseRecoveryFileSource(input: unknown): RecoveryFileSource {
  const result = v.safeParse(recoveryFileSourceSchema, input)
  if (!result.success)
    throw new RecoverySourceValidationError(
      'Recovery file identity is invalid; the backup is retained.'
    )
  return result.output
}

export function createRecoveryMetadata(input: RecoverySnapshotInput): RecoverySnapshotMeta {
  const metadata: RecoverySnapshotMeta = {
    id: input.id,
    documentName: input.documentName || 'Untitled',
    updatedAt: new Date().toISOString(),
    formatVersion: input.graph ? 2 : 1
  }
  if (input.figBytes) {
    metadata.byteLength = input.figBytes.byteLength
    const layerIds = parseRecoveryLayerIds(input.layerIds)
    if (layerIds?.length) metadata.layerIds = layerIds
  }
  if (input.source !== undefined) metadata.source = parseRecoveryFileSource(input.source)
  return metadata
}

export function parseRecoveryLayerIds(input: unknown): RecoveryLayerIds | undefined {
  const result = v.safeParse(recoveryLayerIdsSchema, input)
  return result.success ? result.output : undefined
}
