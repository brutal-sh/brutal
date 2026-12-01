import { createRecoveryMetadata } from '@/app/document/recovery/metadata'
import type {
  RecoverySnapshot,
  RecoverySnapshotInput,
  RecoveryStore
} from '@/app/document/recovery/types'

export function createMemoryRecoveryStore(): RecoveryStore {
  const snapshots = new Map<string, RecoverySnapshot>()

  return {
    async list() {
      return [...snapshots.values()]
        .map(({ figBytes: _figBytes, graph: _graph, ...metadata }) => structuredClone(metadata))
        .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    },
    async read(id: string) {
      const snapshot = snapshots.get(id)
      return snapshot ? structuredClone(snapshot) : null
    },
    async write(input: RecoverySnapshotInput) {
      const metadata = createRecoveryMetadata(input)
      snapshots.set(input.id, {
        ...metadata,
        ...(input.graph
          ? { graph: structuredClone(input.graph) }
          : { figBytes: new Uint8Array(input.figBytes) })
      })
      return structuredClone(metadata)
    },
    async retain() {
      return false
    },
    async remove(id: string) {
      snapshots.delete(id)
    },
    async clear() {
      snapshots.clear()
    }
  }
}
