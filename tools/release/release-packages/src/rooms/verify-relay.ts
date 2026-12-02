import * as v from 'valibot'

import { roomsIssuerURL } from './issuer-url'

const MAC_ORIGIN = 'tauri://localhost'
const REQUEST_TIMEOUT_MS = 8_000

const turnURLSchema = v.pipe(v.string(), v.maxLength(512), v.regex(/^turns?:[^\s]+$/i))
const credentialSchema = v.pipe(v.string(), v.nonEmpty(), v.maxLength(512))
const turnServerSchema = v.object({
  urls: v.union([turnURLSchema, v.pipe(v.array(turnURLSchema), v.minLength(1), v.maxLength(8))]),
  username: credentialSchema,
  credential: credentialSchema
})
const turnResponseSchema = v.object({ iceServers: v.pipe(v.array(v.unknown()), v.maxLength(16)) })

async function read(url: URL, description: string, origin?: string): Promise<Response> {
  let response: Response
  try {
    response = await fetch(url, {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: origin ? { Origin: origin } : undefined
    })
  } catch {
    throw new Error(`${description} could not be reached over HTTPS without a redirect.`)
  }
  if (!response.ok) throw new Error(`${description} returned HTTP ${response.status}.`)
  return response
}

function allowsIssuer(policy: string, room: URL, endpoint: URL): boolean {
  return policy.split(',').every((entry) => {
    const connect = entry
      .split(';')
      .map((directive) => directive.trim().split(/\s+/))
      .find(([name]) => name.toLowerCase() === 'connect-src')
    const sources = connect?.slice(1) ?? []
    return (
      sources.includes(endpoint.origin) ||
      (endpoint.origin === room.origin && sources.includes("'self'"))
    )
  })
}

async function verifyIssuerOrigin(endpoint: URL, origin: string) {
  const description = `Rooms credential endpoint for ${origin}`
  const reply = await read(endpoint, description, origin)
  if (reply.headers.get('access-control-allow-origin') !== origin) {
    throw new Error(`${description} did not return the matching CORS origin.`)
  }
  const cachePolicy = reply.headers.get('cache-control') ?? ''
  if (!cachePolicy.split(',').some((directive) => directive.trim().toLowerCase() === 'no-store')) {
    throw new Error(`${description} must send Cache-Control: no-store.`)
  }
  const body: unknown = await reply.json().catch(() => null)
  const parsed = v.safeParse(turnResponseSchema, body)
  const count = parsed.success
    ? parsed.output.iceServers.filter((entry) => v.is(turnServerSchema, entry)).length
    : 0
  if (count === 0) throw new Error(`${description} returned no usable TURN servers.`)
  return { origin, usableTurnServers: count }
}

export async function verifyRoomsRelay(roomURL: string, issuerURL: string) {
  const room = new URL(roomURL)
  if (
    room.protocol !== 'https:' ||
    room.username ||
    room.password ||
    !/^\/rooms\/[^/]+\/$/.test(room.pathname)
  ) {
    throw new Error('Pass a deployed HTTPS Rooms link with its trailing slash.')
  }
  const endpoint = roomsIssuerURL(issuerURL)
  const page = await read(room, 'Public Rooms page')
  const policy = page.headers.get('content-security-policy') ?? ''
  if (!allowsIssuer(policy, room, endpoint)) {
    throw new Error(`Public Rooms connect-src is missing ${endpoint.origin}.`)
  }
  const browser = await verifyIssuerOrigin(endpoint, room.origin)
  const desktop = await verifyIssuerOrigin(endpoint, MAC_ORIGIN)
  return { issuerOrigin: endpoint.origin, checkedOrigins: [browser, desktop] }
}

if (import.meta.main) {
  const roomURL = Bun.argv[2]
  const endpoint = process.env.VITE_BRUTAL_TURN_CREDENTIALS_URL
  if (!roomURL || !endpoint) {
    throw new Error('Set VITE_BRUTAL_TURN_CREDENTIALS_URL and pass the disposable public room URL.')
  }
  console.log(JSON.stringify(await verifyRoomsRelay(roomURL, endpoint), null, 2))
}
