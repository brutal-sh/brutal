import {
  createUnifont,
  providers,
  type GoogleFamilyOptions,
  type ProviderContext,
  type RemoteFontSource,
  type ResolveFontOptions,
  type Unifont
} from 'unifont'

import type { WebFontFetch, WebFontProviderId } from '#core/text/web-fonts'

export type WebFontProvider =
  | ReturnType<typeof providers.google>
  | ReturnType<typeof providers.googleicons>
  | ReturnType<typeof providers.fontsource>
  | ReturnType<typeof providers.bunny>
  | ReturnType<typeof providers.fontshare>
/** One or more providers behind a provider setting. */
export type WebFontProviders = [WebFontProvider, ...WebFontProvider[]]
export type WebUnifont = Unifont<WebFontProviders>
export type WebFontResolveOptions = Pick<
  ResolveFontOptions<{ google?: GoogleFamilyOptions }>,
  'weights' | 'styles' | 'formats' | 'subsets' | 'variableAxis' | 'options'
>

/**
 * The unifont providers behind each provider setting. Google serves its Material Symbols from
 * its icon catalogue, as variable fonts with every axis, so its setting covers both.
 */
export const providerFactories = {
  google: (): WebFontProviders => [providers.google(), providers.googleicons()],
  fontsource: (): WebFontProviders => [providers.fontsource()],
  bunny: (): WebFontProviders => [providers.bunny()],
  fontshare: (): WebFontProviders => [providers.fontshare()]
} satisfies Record<WebFontProviderId, () => WebFontProviders>

/**
 * Hosts used by the font providers for metadata and stylesheets.
 */
const WEB_FONT_PROVIDER_HOSTS = new Set([
  'api.fontshare.com',
  'api.fontsource.org',
  'cdn.jsdelivr.net',
  'fonts.bunny.net',
  'fonts.google.com',
  'fonts.googleapis.com'
])

function isWebFontProviderURL(value: string): boolean {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  return url.protocol === 'https:' && WEB_FONT_PROVIDER_HOSTS.has(url.hostname)
}

function useHostFetch<P extends WebFontProvider>(provider: P, fetcher: WebFontFetch): P {
  const initialize = (context: ProviderContext) =>
    provider({
      ...context,
      async fetch(url, init) {
        if (!isWebFontProviderURL(url)) return context.fetch(url, init)
        // Let the resolver try the next available source after a failed host request.
        const response = await fetcher(url, init)
        if (!response.ok) throw new Error(`Font provider responded with HTTP ${response.status}`)
        return response
      }
    })
  return Object.assign(initialize, provider)
}

export async function createProviderUnifont(
  provider: WebFontProviderId,
  fetcher: WebFontFetch | null = null
): Promise<WebUnifont> {
  // The providers use the host's transport independently, even when another request is stalled.
  const [first, ...rest] = providerFactories[provider]()
  const sources: WebFontProviders = fetcher
    ? [useHostFetch(first, fetcher), ...rest.map((source) => useHostFetch(source, fetcher))]
    : [first, ...rest]
  return createUnifont(sources, { throwOnError: false, apiBase: false })
}

export function isRemoteFontSource(
  source: RemoteFontSource | { name: string }
): source is RemoteFontSource {
  return 'url' in source
}
