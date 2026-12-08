import * as v from 'valibot'

export const MAX_CAPTURE_BYTES = 16 * 1024 * 1024
export const PREVIEW_PRESETS = [
  { value: 'desktop', label: 'Desktop', width: 1280, height: 800 },
  { value: 'phone', label: 'Phone', width: 390, height: 844 },
  { value: 'tablet', label: 'Tablet', width: 1180, height: 820 }
] as const

export type PreviewPreset = (typeof PREVIEW_PRESETS)[number]
const storedZoomSchema = v.fallback(
  v.pipe(
    v.number(),
    v.finite(),
    v.transform((value) => Math.min(1.5, Math.max(0.1, value)))
  ),
  0.5
)
const responsiveZoomSchema = v.fallback(
  v.pipe(
    v.number(),
    v.finite(),
    v.transform((value) => Math.min(1.5, Math.max(0.25, value)))
  ),
  0.5
)
export const browserViewportPreferencesSchema = v.pipe(
  v.object({
    preset: v.fallback(v.picklist(['desktop', 'phone', 'tablet']), 'desktop'),
    zoom: storedZoomSchema,
    responsiveZoom: responsiveZoomSchema
  }),
  v.transform((choice) => ({
    ...choice,
    zoom: choice.preset === 'desktop' ? Math.max(0.25, choice.zoom) : choice.zoom
  }))
)
export type BrowserViewportPreferences = v.InferOutput<typeof browserViewportPreferencesSchema>
export type PreviewAction = 'back' | 'forward' | 'reload' | 'focus' | 'close'

export const PREVIEW_SEARCH_ENGINES = ['google', 'baidu'] as const
export type PreviewSearchEngine = (typeof PREVIEW_SEARCH_ENGINES)[number]

const SEARCH_DESTINATIONS = {
  google: { url: 'https://www.google.com/search', parameter: 'q' },
  baidu: { url: 'https://www.baidu.com/s', parameter: 'wd' }
} satisfies Record<PreviewSearchEngine, { url: string; parameter: string }>

function isLocalAddress(value: string): boolean {
  return /^(?:localhost(?:[:/?#]|$)|(?:\d{1,3}\.){3}\d{1,3}(?:[:/?#]|$)|\[[:.\da-f]+\](?:[:/?#]|$))/i.test(
    value
  )
}

export function previewAddressLabel(input: string): string {
  try {
    const url = new URL(input)
    const defaultScheme = isLocalAddress(url.host) ? 'http:' : 'https:'
    const label =
      url.protocol === defaultScheme ? url.href.slice(url.protocol.length + 2) : url.href
    return url.pathname === '/' && !url.search && !url.hash ? label.replace(/\/$/, '') : label
  } catch {
    return input
  }
}

export function previewURL(input: string, authorizedExportURL?: string): string {
  if (authorizedExportURL?.startsWith('file:') && input === authorizedExportURL) return input
  let url: URL
  try {
    const value = input.trim()
    if (!value || /^[\\/]/.test(value)) throw new Error('Missing web address')
    const hostPort = /^(?:localhost|[\da-z-]+(?:\.[\da-z-]+)+):\d+(?:[/?#]|$)/i.test(value)
    const scheme = /^[a-z][a-z\d+.-]*:/i.test(value) && !hostPort
    url = new URL(scheme ? value : `${isLocalAddress(value) ? 'http' : 'https'}://${value}`)
  } catch {
    throw new Error('Enter a valid web address.')
  }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) {
    throw new Error('Only HTTP and HTTPS pages can be previewed.')
  }
  if (url.username || url.password) throw new Error('Remove credentials from the address.')
  if (url.hostname === 'tauri.localhost')
    throw new Error('The editor cannot be opened as a preview.')
  return url.href
}

/** Resolve only a typed submission. Saved addresses and link navigation use previewURL. */
export function previewInputURL(
  input: string,
  engine: PreviewSearchEngine,
  authorizedExportURL?: string
): string {
  const value = input.trim()
  const host = value.split(/[/?#]/, 1)[0] ?? ''
  if (
    !value ||
    /^[./\\[]|^[a-z][a-z\d+.-]*:/i.test(value) ||
    isLocalAddress(value) ||
    host.includes('@') ||
    (!/\s/.test(host) && (host.includes('.') || host !== value))
  ) {
    return previewURL(input, authorizedExportURL)
  }
  const destination = SEARCH_DESTINATIONS[engine]
  const url = new URL(destination.url)
  url.searchParams.set(destination.parameter, value)
  return url.href
}

export const previewStatusSchema = v.object({
  url: v.string(),
  title: v.string(),
  width: v.number(),
  height: v.number(),
  captureAvailable: v.boolean(),
  documentRelative: v.optional(v.boolean()),
  loading: v.optional(v.boolean(), false),
  navigationFailed: v.optional(v.boolean()),
  failedUrl: v.optional(v.string()),
  canGoBack: v.optional(v.boolean()),
  canGoForward: v.optional(v.boolean())
})
export type PreviewStatus = v.InferOutput<typeof previewStatusSchema>

export const canvasBrowserInputSchema = v.variant('kind', [
  v.object({ kind: v.literal('picker-cancelled'), token: v.pipe(v.string(), v.uuid()) }),
  v.object({ kind: v.literal('focus-returned') }),
  v.object({ kind: v.literal('focused') }),
  v.object({ kind: v.literal('clicked') })
])
export type CanvasBrowserInput = v.InferOutput<typeof canvasBrowserInputSchema>

export function captureBytes(input: unknown): Uint8Array<ArrayBuffer> {
  if (!(input instanceof ArrayBuffer)) throw new Error('The browser returned an invalid image.')
  const bytes = new Uint8Array(input)
  if (bytes.length > MAX_CAPTURE_BYTES) throw new Error('The captured image is too large.')
  const signature = [137, 80, 78, 71, 13, 10, 26, 10]
  if (!signature.every((byte, i) => bytes[i] === byte)) {
    throw new Error('The browser did not return a PNG image.')
  }
  return bytes
}
