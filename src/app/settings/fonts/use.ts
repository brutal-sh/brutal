import { computed, ref } from 'vue'

import type {
  FontFamilyOption,
  LocalFontAccessState,
  WebFontProviderId
} from '@open-pencil/core/text'
import { useI18n } from '@open-pencil/vue/i18n'

import {
  clearDownloadedFontCache,
  downloadedFontCacheSummary,
  fallbackPackStatus,
  fontProviderSettings,
  localFontAccessState,
  onlineFontsEnabled,
  predownloadFallbackFonts,
  requestLocalFontAccess,
  type FontProviderSettings
} from '@/app/editor/fonts'
import type { DownloadedFontCacheSummary } from '@/app/editor/fonts/cache'
import type { FallbackPack, FallbackPackStatus } from '@/app/editor/fonts/fallback-pack'
import { useDateFormat } from '@/app/i18n/date'

type FontCacheSummary = DownloadedFontCacheSummary

export interface FontSettingsActions {
  clearDownloadedFontCache: () => Promise<void>
  downloadedFontCacheSummary: () => Promise<FontCacheSummary>
  fallbackPackStatus: () => Promise<FallbackPackStatus>
  localFontAccessState: () => LocalFontAccessState
  predownloadFallbackFonts: () => Promise<void>
  requestLocalFontAccess: () => Promise<string[] | FontFamilyOption[]>
  onlineFontsEnabled: { value: boolean }
  fontProviderSettings: { value: FontProviderSettings }
}

export type FontSettingsBusyAction = 'access' | 'download' | 'clear' | 'refresh'

const defaultActions: FontSettingsActions = {
  clearDownloadedFontCache,
  downloadedFontCacheSummary,
  fallbackPackStatus,
  localFontAccessState,
  predownloadFallbackFonts,
  requestLocalFontAccess,
  onlineFontsEnabled,
  fontProviderSettings
}

export function useFontSettings(actions: FontSettingsActions = defaultActions) {
  const { common, fonts } = useI18n()
  const dates = useDateFormat()
  const cacheCount = ref(0)
  const cacheByteLength = ref(0)
  const cacheUpdatedAt = ref<number | null>(null)
  const accessState = ref(actions.localFontAccessState())
  const busyAction = ref<FontSettingsBusyAction | null>(null)
  const status = ref('')
  const missingFallbackPacks = ref<FallbackPack[]>(['cjk', 'arabic'])
  const packFileCount = ref(0)
  const attemptedDownload = ref(false)
  const fallbackDownloadState = computed(() => {
    if (missingFallbackPacks.value.length === 0) return 'downloaded'
    return attemptedDownload.value || packFileCount.value > 0 ? 'retry' : 'download'
  })
  const onlineFontsEnabled = actions.onlineFontsEnabled
  const fontProviderSettings = actions.fontProviderSettings

  const accessStateLabel = computed(() => {
    if (accessState.value === 'granted') return common.value.enabled
    if (accessState.value === 'denied') return common.value.denied
    if (accessState.value === 'unsupported') return common.value.unavailable
    return common.value.notRequested
  })

  const cacheSize = computed(() => {
    if (cacheByteLength.value === 0) return '0 MB'
    return `${(cacheByteLength.value / 1024 / 1024).toFixed(1)} MB`
  })

  const cacheUpdatedLabel = computed(() => {
    if (cacheUpdatedAt.value === null) return common.value.never
    return dates.format(cacheUpdatedAt.value, 'date')
  })

  const canRequestLocalFonts = computed(
    () => accessState.value === 'prompt' || accessState.value === 'denied'
  )

  async function refreshSummary() {
    busyAction.value = busyAction.value ?? 'refresh'
    try {
      const [summary, packs] = await Promise.all([
        actions.downloadedFontCacheSummary(),
        actions.fallbackPackStatus()
      ])
      missingFallbackPacks.value = packs.missing
      packFileCount.value = packs.count
      cacheCount.value = summary.count + packs.count
      cacheByteLength.value = summary.byteLength + packs.byteLength
      cacheUpdatedAt.value =
        packs.updatedAt === null
          ? summary.updatedAt
          : Math.max(packs.updatedAt, summary.updatedAt ?? packs.updatedAt)
      accessState.value = actions.localFontAccessState()
    } finally {
      if (busyAction.value === 'refresh') busyAction.value = null
    }
  }

  async function requestAccess() {
    busyAction.value = 'access'
    status.value = ''
    try {
      await actions.requestLocalFontAccess()
      accessState.value = actions.localFontAccessState()
      status.value = fonts.value.localFontAccessEnabled
    } catch {
      accessState.value = actions.localFontAccessState()
      status.value = fonts.value.localFontAccessNotGranted
    } finally {
      busyAction.value = null
    }
  }

  function setOnlineFontsEnabled(enabled: boolean) {
    onlineFontsEnabled.value = enabled
    status.value = enabled
      ? fonts.value.onlineFontProvidersEnabled
      : fonts.value.onlineFontProvidersDisabled
  }

  function setFontProviderEnabled(provider: WebFontProviderId, enabled: boolean) {
    fontProviderSettings.value = { ...fontProviderSettings.value, [provider]: enabled }
    status.value = enabled
      ? fonts.value.providerEnabled({ provider })
      : fonts.value.providerDisabled({ provider })
  }

  async function downloadFallbacks() {
    busyAction.value = 'download'
    attemptedDownload.value = true
    status.value = ''
    try {
      await actions.predownloadFallbackFonts()
      await refreshSummary()
      status.value =
        fallbackDownloadState.value === 'downloaded'
          ? fonts.value.fallbackDownloaded
          : fonts.value.fallbackDownloadFailed
    } catch {
      status.value = fonts.value.fallbackDownloadFailed
    } finally {
      busyAction.value = null
    }
  }

  async function clearCache() {
    busyAction.value = 'clear'
    status.value = ''
    try {
      await actions.clearDownloadedFontCache()
      attemptedDownload.value = false
      await refreshSummary()
      if (cacheCount.value !== 0) {
        status.value = fonts.value.downloadedFontCacheClearFailed
        return
      }
      status.value = fonts.value.downloadedFontCacheCleared
    } catch {
      status.value = fonts.value.downloadedFontCacheClearFailed
    } finally {
      busyAction.value = null
    }
  }

  return {
    accessState,
    accessStateLabel,
    busyAction,
    fallbackDownloadState,
    missingFallbackPacks,
    canRequestLocalFonts,
    cacheCount,
    cacheSize,
    cacheUpdatedLabel,
    status,
    onlineFontsEnabled,
    fontProviderSettings,
    clearCache,
    downloadFallbacks,
    refreshSummary,
    requestAccess,
    setOnlineFontsEnabled,
    setFontProviderEnabled
  }
}
