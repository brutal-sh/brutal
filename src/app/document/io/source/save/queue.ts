import { shallowRef } from 'vue'

import type { createDocumentChanges } from '@/app/document/io/changes'

import { createSourceSaveFeedback } from './feedback'

export function createSourceSaveQueue(
  changes: ReturnType<typeof createDocumentChanges>,
  afterSave: () => Promise<void>
) {
  const lastFailure = shallowRef(false)
  const feedback = createSourceSaveFeedback()
  let pendingSave: Promise<boolean> | null = null
  let disposed = false

  function serialize(operation: () => Promise<boolean>): Promise<boolean> {
    const run = () => (disposed ? Promise.resolve(false) : operation())
    // Start an idle save immediately, preserving the file picker's user activation.
    const result = pendingSave ? pendingSave.then(run, run) : run()
    pendingSave = result
    const settled = () => {
      if (pendingSave === result) pendingSave = null
    }
    void result.then(settled, settled)
    return result
  }

  async function track(save: () => Promise<boolean>) {
    const revision = changes.capture()
    const saved = await save()
    if (saved) {
      changes.markSaved(revision)
      await afterSave()
    }
    return saved
  }

  async function userSave(save: () => Promise<boolean>) {
    lastFailure.value = false
    feedback.clear()
    try {
      return await track(save)
    } catch (error) {
      lastFailure.value = true
      await feedback.show(error)
      return false
    }
  }

  return {
    serialize,
    getPendingSave: () => pendingSave,
    track,
    userSave,
    lastFailure,
    permissionFailure: feedback.permissionFailure,
    dismissPermissionFailure: feedback.clear,
    dispose: () => {
      disposed = true
    }
  }
}
