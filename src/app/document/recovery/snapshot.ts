import { markRecoveryProtected } from '@/app/document/recovery/lifecycle'
import { hasManagedRecoverySource, type RecoveryRuntime } from '@/app/document/recovery/runtime'
import type { RecoverySnapshotInput } from '@/app/document/recovery/types'

function isActiveGeneration(runtime: RecoveryRuntime, generation: number): boolean {
  return !runtime.disposed && generation === runtime.lifecycleGeneration
}

async function runWrites(runtime: RecoveryRuntime, generation: number): Promise<void> {
  if (!isActiveGeneration(runtime, generation) || !runtime.isEnabled()) return
  if (hasManagedRecoverySource(runtime) || runtime.requestedVersion === runtime.protectedVersion)
    return
  const version = runtime.requestedVersion
  const source = runtime.getSource()
  const snapshot = await runtime.buildFigFile()
  if (!canStoreSnapshot(runtime, generation)) return
  const input: RecoverySnapshotInput = {
    id: runtime.id,
    documentName: runtime.state.documentName,
    figBytes: snapshot instanceof Uint8Array ? snapshot : snapshot.figBytes
  }
  if (!(snapshot instanceof Uint8Array) && snapshot.layerIds) input.layerIds = snapshot.layerIds
  if (source !== null) input.source = source
  await runtime.store.write(input)
  runtime.persistedVersion = version
  if (generation !== runtime.lifecycleGeneration) return
  runtime.protectedVersion = version
  if (runtime.requestedVersion !== version) await runWrites(runtime, generation)
}

export async function persistRecovery(runtime: RecoveryRuntime): Promise<void> {
  await runtime.cleanup
  if (runtime.disposed || hasManagedRecoverySource(runtime) || !runtime.isEnabled()) return
  runtime.requestedVersion = runtime.version()
  if (!runtime.hasUnsavedChanges()) {
    await markRecoveryProtected(runtime, runtime.requestedVersion)
    // A new edit may arrive while the old snapshot is being removed.
    if (runtime.hasUnsavedChanges()) await persistRecovery(runtime)
    return
  }
  if (runtime.requestedVersion === runtime.protectedVersion) return
  if (!runtime.writing) {
    const generation = runtime.lifecycleGeneration
    runtime.writing = runWrites(runtime, generation).finally(() => {
      runtime.writing = null
    })
  }
  await runtime.writing
}

function canStoreSnapshot(runtime: RecoveryRuntime, generation: number): boolean {
  return (
    generation === runtime.lifecycleGeneration &&
    !hasManagedRecoverySource(runtime) &&
    runtime.isEnabled()
  )
}
