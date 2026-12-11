import { tryOnScopeDispose } from '@vueuse/core'
import { computed, ref, watch, type Ref } from 'vue'

import {
  setVectorizeCredential,
  vectorizeCredentialStatus,
  vectorizeProviderID,
  VECTORIZE_PROVIDER_DEFINITIONS,
  VECTORIZE_METHOD_OPTIONS,
  type VectorizeMethod
} from '@/app/editor/vectorize'
import type { CredentialStatus } from '@/app/settings/credentials/types'

const vectorizeServices = { status: vectorizeCredentialStatus, set: setVectorizeCredential }

const providerOptions = VECTORIZE_METHOD_OPTIONS.map((definition) => ({
  value: definition.id,
  label: definition.name
}))

function useCredentialStatus(
  keyDraft: Ref<string>,
  selectedProvider: Readonly<Ref<VectorizeMethod>>,
  services: typeof vectorizeServices
) {
  const keyStatus = ref<CredentialStatus>('missing')
  const error = ref('')
  let version = 0
  let disposed = false

  tryOnScopeDispose(() => {
    disposed = true
    version++
    keyDraft.value = ''
  })

  async function refreshStatus(): Promise<void> {
    const request = begin()
    const id = selectedProvider.value

    try {
      const status = id === 'local' ? 'missing' : await services.status(id)
      if (isCurrent(request)) keyStatus.value = status
    } catch (cause) {
      if (isCurrent(request)) error.value = cause instanceof Error ? cause.message : String(cause)
    }
  }

  function isDisposed() {
    return disposed
  }

  const begin = () => ++version
  const isCurrent = (request: number) => !disposed && version === request
  watch(
    selectedProvider,
    () => {
      keyDraft.value = ''
      keyStatus.value = 'missing'
      error.value = ''
      void refreshStatus()
    },
    { immediate: true, flush: 'sync' }
  )

  return { keyStatus, error, refreshStatus, begin, isCurrent, isDisposed }
}

export function useVectorizeSettings(
  keyDraft: Ref<string>,
  selectedProvider: Readonly<Ref<VectorizeMethod>> = vectorizeProviderID,
  services = vectorizeServices
) {
  const { keyStatus, error, refreshStatus, begin, isCurrent, isDisposed } = useCredentialStatus(
    keyDraft,
    selectedProvider,
    services
  )
  const provider = computed(() =>
    VECTORIZE_PROVIDER_DEFINITIONS.find((definition) => definition.id === selectedProvider.value)
  )
  async function updateCredential(clear: boolean): Promise<boolean> {
    const value = keyDraft.value
    if (isDisposed()) return false
    if (!clear && !value.trim()) return true

    const request = begin()
    const id = selectedProvider.value
    if (id === 'local') return true
    error.value = ''

    try {
      await services.set(id, clear ? '' : value)
      if (!isCurrent(request)) return false
      if (keyDraft.value === value) keyDraft.value = ''
      await refreshStatus()
      return !isDisposed()
    } catch (cause) {
      if (isCurrent(request)) error.value = cause instanceof Error ? cause.message : String(cause)
      return false
    }
  }

  return {
    keyStatus,
    error,
    provider,
    providerOptions,
    saveCredential: () => updateCredential(false),
    clearCredential: () => updateCredential(true)
  }
}
