import type * as v from 'valibot'

import type { EditorRecoveryGraph } from '@open-pencil/core/io'

import type {
  recoveryFileSourceSchema,
  recoveryLayerIdsSchema
} from '@/app/document/recovery/schema'

export type RecoveryFileSource = v.InferOutput<typeof recoveryFileSourceSchema>
export type RecoveryLayerIds = v.InferOutput<typeof recoveryLayerIdsSchema>

export interface RecoverySnapshotMeta {
  id: string
  documentName: string
  updatedAt: string
  byteLength?: number
  formatVersion: 1 | 2
  source?: RecoveryFileSource
  retainedOnClose?: true
  layerIds?: RecoveryLayerIds
}

type RecoveryPayload =
  | { figBytes: Uint8Array; graph?: never }
  | { graph: EditorRecoveryGraph; figBytes?: never }

export type RecoverySnapshot = RecoverySnapshotMeta & RecoveryPayload

export type RecoverySnapshotData = RecoveryPayload & {
  layerIds?: RecoveryLayerIds
}

export type RecoverySnapshotInput = RecoverySnapshotData & {
  source?: RecoveryFileSource
  id: string
  documentName: string
}

export interface RecoveryStore {
  list(): Promise<RecoverySnapshotMeta[]>
  read(id: string): Promise<RecoverySnapshot | null>
  write(input: RecoverySnapshotInput): Promise<RecoverySnapshotMeta>
  retain(id: string): Promise<boolean>
  remove(id: string): Promise<void>
  clear(): Promise<void>
}

export interface DocumentRecoveryOptions {
  state: { documentName: string }
  /** The document's content revision; rendering and layout do not advance it. */
  version: () => number
  buildSnapshot: () =>
    | RecoverySnapshotData
    | Uint8Array
    | Promise<RecoverySnapshotData | Uint8Array>
  hasWritableSource: () => boolean
  /** Confirmed local-file identity; absent for drafts and managed/provisional targets. */
  getSource?: () => RecoveryFileSource | null
  hasUnsavedChanges?: () => boolean
  isEnabled?: () => boolean
  store?: RecoveryStore
  recoveryId?: string
}

export interface DocumentRecoveryController {
  getRecoveryId(): string
  adoptRecoverySnapshot(id: string): Promise<void>
  getRecoveryCloseVersion(): number | null
  retainOnClose(version: number): Promise<boolean>
  persistNow(): Promise<void>
  markProtectedVersion(version: number): Promise<void>
  discardRecovery(): Promise<void>
  disposeRecovery(): void
}
