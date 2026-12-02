import { useEffectsControls } from '@open-pencil/vue/controls/effects'

import { useEditorStore } from '@/app/editor/active-store'

export function useDocumentEffectsControls() {
  const store = useEditorStore()
  return useEffectsControls(() => {
    const { handle, path } = store.getSourceIdentity()
    return /\.pen$/i.test(handle?.name ?? path ?? '') ? 'PEN' : undefined
  })
}
