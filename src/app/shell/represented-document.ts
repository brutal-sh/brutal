import { invoke } from '@tauri-apps/api/core'
import { platform } from '@tauri-apps/plugin-os'
import { watch } from 'vue'

import { activeTab } from '@/app/tabs'
import { IS_TAURI } from '@/constants'

export function useRepresentedDocument() {
  if (!IS_TAURI || platform() !== 'macos') return

  watch(
    () => {
      const tab = activeTab.value
      if (tab?.kind !== 'document') return null
      const path = tab.store.getDocumentFilePath()
      // A planned save destination does not represent the window until the write succeeds.
      return path === tab.store.getSourceIdentity().path ? path : null
    },
    (path) => {
      void invoke('set_represented_document', { path }).catch((error: unknown) => {
        console.warn('[Window] Could not update the represented document:', error)
      })
    },
    { immediate: true }
  )
}
