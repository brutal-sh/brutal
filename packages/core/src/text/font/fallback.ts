import { fontFallbackEntry, type FontFallbackScript } from '#core/text/fallbacks'
export type OfflineFallbackLoader = (family: string) => Promise<ArrayBuffer | null>

type FallbackSources = {
  loadLocal: (family: string) => Promise<ArrayBuffer | null>
  loadRemote: (
    family: string,
    characters: string,
    signal?: AbortSignal
  ) => Promise<ArrayBuffer | null>
  register: (family: string, data: ArrayBuffer, source?: 'fallback' | 'cache') => ArrayBuffer | null
}
export class FontFallbacks {
  constructor(private readonly sources: FallbackSources) {}

  private offlineLoader: OfflineFallbackLoader | null = null
  private fallbackUserAgent: string | undefined
  private cjkFallbackFamilies: string[] = []
  private cjkFallbackPromise: Promise<string[]> | null = null
  private arabicFallbackFamilies: string[] = []
  private arabicFallbackPromise: Promise<string[]> | null = null

  setOfflineLoader(loader: OfflineFallbackLoader | null): void {
    this.offlineLoader = loader
  }

  setFallbackUserAgent(userAgent: string | undefined): void {
    this.fallbackUserAgent = userAgent
  }

  async ensureCJKFallback(): Promise<string[]> {
    if (this.cjkFallbackFamilies.length > 0) return this.cjkFallbackFamilies
    if (this.cjkFallbackPromise) return this.cjkFallbackPromise

    this.cjkFallbackPromise = this.ensureFallbackFamilies('cjk', this.cjkFallbackFamilies).finally(
      () => {
        this.cjkFallbackPromise = null
      }
    )
    return this.cjkFallbackPromise
  }

  getCJKFallbackFamilies(): string[] {
    return this.cjkFallbackFamilies
  }

  setCJKFallbackFamily(family: string): void {
    if (!this.cjkFallbackFamilies.includes(family)) {
      this.cjkFallbackFamilies.push(family)
    }
  }

  async ensureArabicFallback(): Promise<string[]> {
    if (this.arabicFallbackFamilies.length > 0) return this.arabicFallbackFamilies
    if (this.arabicFallbackPromise) return this.arabicFallbackPromise

    this.arabicFallbackPromise = this.ensureFallbackFamilies(
      'arabic',
      this.arabicFallbackFamilies
    ).finally(() => {
      this.arabicFallbackPromise = null
    })
    return this.arabicFallbackPromise
  }

  async ensureFallbackPack(
    scripts: FontFallbackScript[] = ['cjk', 'arabic'],
    characters = '',
    signal?: AbortSignal
  ): Promise<Partial<Record<FontFallbackScript, string[]>>> {
    signal?.throwIfAborted()
    const result: Partial<Record<FontFallbackScript, string[]>> = {}
    await Promise.all(
      scripts.map(async (script) => {
        signal?.throwIfAborted()
        const target = script === 'arabic' ? this.arabicFallbackFamilies : this.cjkFallbackFamilies
        if (signal) {
          result[script] = await this.ensureFallbackFamilies(script, target, characters, signal)
        } else if (script === 'arabic' && !characters) {
          result[script] = await this.ensureArabicFallback()
        } else if (script === 'cjk' && !characters) {
          result[script] = await this.ensureCJKFallback()
        } else {
          result[script] = await this.ensureFallbackFamilies(script, target, characters)
        }
      })
    )
    signal?.throwIfAborted()
    return result
  }

  getArabicFallbackFamilies(): string[] {
    return this.arabicFallbackFamilies
  }

  setArabicFallbackFamily(family: string): void {
    if (!this.arabicFallbackFamilies.includes(family)) {
      this.arabicFallbackFamilies.push(family)
    }
  }

  private async ensureFallbackFamilies(
    script: FontFallbackScript,
    targetFamilies: string[],
    characters = '',
    signal?: AbortSignal
  ): Promise<string[]> {
    signal?.throwIfAborted()
    const manifest = fontFallbackEntry(script, this.fallbackUserAgent)

    for (const family of manifest.localFamilies) {
      signal?.throwIfAborted()
      const buffer = await this.sources.loadLocal(family)
      signal?.throwIfAborted()
      if (buffer && this.sources.register(family, buffer) && !targetFamilies.includes(family)) {
        targetFamilies.push(family)
      }
    }

    const offlineFamilies = await this.loadOfflineFamilies(
      manifest.remoteFamilies,
      targetFamilies,
      script !== 'cjk',
      signal
    )
    const primary = manifest.remoteFamilies[0]
    if (primary && offlineFamilies.has(primary) && script !== 'cjk') return targetFamilies
    if (script === 'arabic' && offlineFamilies.size > 0) return targetFamilies

    if (targetFamilies.length === 0 || characters) {
      const results = await Promise.allSettled(
        manifest.remoteFamilies
          .filter((family) => !offlineFamilies.has(family))
          .map(async (family) => {
            signal?.throwIfAborted()
            const data = await this.sources.loadRemote(family, characters, signal)
            signal?.throwIfAborted()
            return data ? family : null
          })
      )
      for (const result of results) {
        if (
          result.status === 'fulfilled' &&
          result.value &&
          !targetFamilies.includes(result.value)
        ) {
          targetFamilies.push(result.value)
        }
      }
    }

    return targetFamilies
  }

  private async loadOfflineFamilies(
    families: string[],
    targetFamilies: string[],
    preferPrimary: boolean,
    signal?: AbortSignal
  ): Promise<Set<string>> {
    const offline = new Set<string>()
    const load = this.offlineLoader
    if (!load) return offline
    for (const [i, family] of families.entries()) {
      signal?.throwIfAborted()
      const data = await load(family)
      signal?.throwIfAborted()
      if (!data || load !== this.offlineLoader) continue
      this.sources.register(family, data, 'cache')
      offline.add(family)
      if (!targetFamilies.includes(family)) targetFamilies.push(family)
      if (i === 0 && preferPrimary) break
    }
    return offline
  }
}
