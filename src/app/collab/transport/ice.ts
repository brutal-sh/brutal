import * as v from 'valibot'

const RELAY_REQUEST_TIMEOUT_MS = 4_000
const turnURLSchema = v.pipe(v.string(), v.maxLength(512), v.regex(/^turns?:[^\s]+$/i))
const turnServerSchema = v.object({
  urls: v.union([turnURLSchema, v.pipe(v.array(turnURLSchema), v.minLength(1), v.maxLength(8))]),
  username: v.pipe(v.string(), v.nonEmpty(), v.maxLength(512)),
  credential: v.pipe(v.string(), v.nonEmpty(), v.maxLength(512))
})
const relayResponseSchema = v.object({ iceServers: v.pipe(v.array(v.unknown()), v.maxLength(16)) })

/** The configured HTTPS broker issues credentials. Direct ICE remains available if it is down. */
export async function fetchRoomRelayServers(
  endpoint: string,
  signal: AbortSignal
): Promise<RTCIceServer[]> {
  try {
    const url = new URL(endpoint)
    if (url.protocol !== 'https:' || url.username || url.password) return []
    const response = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(RELAY_REQUEST_TIMEOUT_MS)]),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer'
    })
    if (!response.ok) return []
    const received: unknown = await response.json()
    const parsed = v.safeParse(relayResponseSchema, received)
    if (!parsed.success) return []
    return parsed.output.iceServers.flatMap((entry) => {
      const result = v.safeParse(turnServerSchema, entry)
      return result.success ? [result.output] : []
    })
  } catch {
    return []
  }
}
