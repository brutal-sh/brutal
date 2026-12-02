import { describe, expect, test } from 'bun:test'

import { DEFAULT_WEB_FONT_PROVIDER_SETTINGS } from '@open-pencil/core/text'

import { useFontSettings, type FontSettingsActions } from '@/app/settings/fonts/use'

function actions(overrides: Partial<FontSettingsActions> = {}): FontSettingsActions {
  let accessState: ReturnType<FontSettingsActions['localFontAccessState']> = 'prompt'
  return {
    async clearDownloadedFontCache() {
      return undefined
    },
    async downloadedFontCacheSummary() {
      return { count: 2, byteLength: 1_572_864, updatedAt: 1_700_000_000_000 }
    },
    localFontAccessState() {
      return accessState
    },
    predownloadFallbackFonts: () => Promise.resolve(),
    async fallbackPackStatus() {
      return { count: 0, byteLength: 0, missing: ['cjk', 'arabic'], updatedAt: null }
    },
    async requestLocalFontAccess() {
      accessState = 'granted'
      return ['Inter']
    },
    onlineFontsEnabled: { value: true },
    fontProviderSettings: { value: { ...DEFAULT_WEB_FONT_PROVIDER_SETTINGS } },
    ...overrides
  }
}

describe('useFontSettings', () => {
  test('loads cache summary and formats labels', async () => {
    const settings = useFontSettings(actions())

    await settings.refreshSummary()

    expect(settings.cacheCount.value).toBe(2)
    expect(settings.accessStateLabel.value).toBe('Not requested')
    expect(settings.canRequestLocalFonts.value).toBe(true)
    expect(settings.cacheSize.value).toBe('1.5 MB')
    expect(settings.cacheUpdatedLabel.value).not.toBe('Never')
    expect(settings.busyAction.value).toBeNull()
  })

  test('requests local font access and updates status', async () => {
    const settings = useFontSettings(actions())

    await settings.requestAccess()

    expect(settings.accessState.value).toBe('granted')
    expect(settings.accessStateLabel.value).toBe('Enabled')
    expect(settings.canRequestLocalFonts.value).toBe(false)
    expect(settings.status.value).toBe('Local font access enabled.')
    expect(settings.busyAction.value).toBeNull()
  })

  test('downloads fallbacks then refreshes cache summary', async () => {
    const calls: string[] = []
    const settings = useFontSettings(
      actions({
        async predownloadFallbackFonts() {
          calls.push('download')
        },
        async fallbackPackStatus() {
          return { count: 5, byteLength: 50_563_432, missing: [], updatedAt: 1_700_000_000_000 }
        },
        async downloadedFontCacheSummary() {
          calls.push('summary')
          return { count: 0, byteLength: 0, updatedAt: null }
        }
      })
    )

    await settings.downloadFallbacks()

    expect(calls).toEqual(['download', 'summary'])
    expect(settings.cacheCount.value).toBe(5)
    expect(settings.cacheUpdatedLabel.value).not.toBe('Never')
    expect(settings.fallbackDownloadState.value).toBe('downloaded')
    expect(settings.status.value).toBe('Fallback fonts downloaded.')
  })

  test('offers a retry if the Arabic pack is still missing after download', async () => {
    const settings = useFontSettings(
      actions({
        async fallbackPackStatus() {
          return {
            count: 4,
            byteLength: 49_718_756,
            missing: ['arabic'],
            updatedAt: 1_700_000_000_000
          }
        }
      })
    )

    await settings.downloadFallbacks()

    expect(settings.fallbackDownloadState.value).toBe('retry')
    expect(settings.missingFallbackPacks.value).toEqual(['arabic'])
    expect(settings.status.value).not.toBe('Fallback fonts downloaded.')
  })

  test('reads the installed state on reopen and resets it after clearing', async () => {
    let installed = true
    const settings = useFontSettings(
      actions({
        async fallbackPackStatus() {
          return installed
            ? { count: 5, byteLength: 50_563_432, missing: [], updatedAt: 1_700_000_000_000 }
            : { count: 0, byteLength: 0, missing: ['cjk', 'arabic'], updatedAt: null }
        },
        async clearDownloadedFontCache() {
          installed = false
        }
      })
    )

    await settings.refreshSummary()
    expect(settings.fallbackDownloadState.value).toBe('downloaded')

    await settings.clearCache()
    expect(settings.fallbackDownloadState.value).toBe('download')
  })

  test('clears cache then refreshes cache summary', async () => {
    const calls: string[] = []
    const settings = useFontSettings(
      actions({
        async clearDownloadedFontCache() {
          calls.push('clear')
        },
        async downloadedFontCacheSummary() {
          calls.push('summary')
          return { count: 0, byteLength: 0, updatedAt: null }
        }
      })
    )

    await settings.clearCache()

    expect(calls).toEqual(['clear', 'summary'])
    expect(settings.cacheCount.value).toBe(0)
    expect(settings.cacheSize.value).toBe('0 MB')
    expect(settings.status.value).toBe('Downloaded font cache cleared.')
  })

  test('reports action failures without leaving busy state stuck', async () => {
    const settings = useFontSettings(
      actions({
        async requestLocalFontAccess() {
          throw new Error('denied')
        }
      })
    )

    await settings.requestAccess()

    expect(settings.status.value).toBe('Local font access was not granted.')
    expect(settings.busyAction.value).toBeNull()
  })
})
