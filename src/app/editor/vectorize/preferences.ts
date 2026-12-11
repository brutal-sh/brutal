import { useLocalStorage } from '@vueuse/core'
import { computed } from 'vue'

import { VECTORIZE_PROVIDER_IDS, type VectorizeMethod } from '@/app/editor/vectorize/types'

const storedProvider = useLocalStorage<string>('open-pencil:vectorize:provider', 'local')

function isVectorizeProviderID(value: string): value is VectorizeMethod {
  return value === 'local' || VECTORIZE_PROVIDER_IDS.some((providerID) => providerID === value)
}

export const vectorizeProviderID = computed<VectorizeMethod>({
  get: () => (isVectorizeProviderID(storedProvider.value) ? storedProvider.value : 'local'),
  set: (providerID) => {
    storedProvider.value = providerID
  }
})
