import type { DBSchema } from 'idb'

import type { EditorRecoveryGraph } from '@open-pencil/core/io'

import { createRecoveryMetadata } from '@/app/document/recovery/metadata'
import type {
  RecoverySnapshot,
  RecoverySnapshotInput,
  RecoverySnapshotMeta,
  RecoveryStore
} from '@/app/document/recovery/types'
import {
  APP_DATABASE_NAMES,
  binaryStorage,
  defineAppDatabase,
  connectAppDatabase,
  readStoredBinary,
  type StoredBinary,
  type AppDatabase
} from '@/app/storage/idb'

const recoveryDatabase = defineAppDatabase<RecoveryDatabase>({
  name: APP_DATABASE_NAMES.recovery,
  version: 1,
  callbacks: {
    upgrade(database) {
      if (!database.objectStoreNames.contains('meta'))
        database.createObjectStore('meta', { keyPath: 'id' })
      if (!database.objectStoreNames.contains('fig')) database.createObjectStore('fig')
    }
  }
})

interface RecoveryDatabase extends DBSchema {
  meta: {
    key: string
    value: RecoverySnapshotMeta
  }
  fig: {
    key: string
    value: StoredBinary | EditorRecoveryGraph
  }
}

export function createIdbRecoveryStore(): RecoveryStore {
  const database = connectAppDatabase(recoveryDatabase)

  return {
    async list() {
      const rows = await (await database.open()).getAll('meta')
      return rows.toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    },

    async read(id: string) {
      const db = await database.open()
      const transaction = db.transaction(['meta', 'fig'])
      const [metadata, stored] = await Promise.all([
        transaction.objectStore('meta').get(id),
        transaction.objectStore('fig').get(id)
      ])
      await transaction.done
      if (!metadata || !stored) return null
      if ('encoding' in stored)
        return metadata.formatVersion === 2 ? { ...metadata, graph: stored } : null
      if (metadata.formatVersion !== 1) return null
      const figBytes = await readStoredBinary(stored)
      return figBytes ? ({ ...metadata, figBytes } satisfies RecoverySnapshot) : null
    },

    write: (input) => writeSnapshot(database, input),

    async retain(id: string) {
      const db = await database.open()
      const transaction = db.transaction(['meta', 'fig'], 'readwrite')
      const meta = transaction.objectStore('meta')
      const [snapshot, backupKey] = await Promise.all([
        meta.get(id),
        transaction.objectStore('fig').getKey(id)
      ])
      const retained = snapshot?.source !== undefined && backupKey !== undefined
      if (retained) await meta.put({ ...snapshot, retainedOnClose: true })
      await transaction.done
      return retained
    },

    async remove(id: string) {
      const db = await database.open()
      const transaction = db.transaction(['meta', 'fig'], 'readwrite')
      await Promise.all([
        transaction.objectStore('meta').delete(id),
        transaction.objectStore('fig').delete(id),
        transaction.done
      ])
    },

    async clear() {
      const db = await database.open()
      const transaction = db.transaction(['meta', 'fig'], 'readwrite')
      await Promise.all([
        transaction.objectStore('meta').clear(),
        transaction.objectStore('fig').clear(),
        transaction.done
      ])
    }
  }
}

async function writeSnapshot(
  database: AppDatabase<RecoveryDatabase>,
  input: RecoverySnapshotInput
) {
  const metadata = createRecoveryMetadata(input)
  const db = await database.open()
  const stored = input.graph ?? (await binaryStorage())(input.figBytes)
  const transaction = db.transaction(['meta', 'fig'], 'readwrite')
  await Promise.all([
    transaction.objectStore('meta').put(metadata),
    transaction.objectStore('fig').put(stored, input.id),
    transaction.done
  ])
  return metadata
}
