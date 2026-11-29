import * as v from 'valibot'

const BRUTAL_ORIGINS = new Set(['https://brutal.sh', 'tauri://localhost'])
const TURN_CREDENTIAL_SECONDS = 4 * 60 * 60
const PROVIDER_TIMEOUT_MS = 2_500
const CLOUDFLARE_TURN_URLS = new Set([
  'turn:turn.cloudflare.com:3478?transport=udp',
  'turn:turn.cloudflare.com:3478?transport=tcp',
  'turn:turn.cloudflare.com:443?transport=udp',
  'turn:turn.cloudflare.com:80?transport=tcp',
  'turns:turn.cloudflare.com:5349?transport=tcp',
  'turns:turn.cloudflare.com:443?transport=tcp'
])

interface IssuanceLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

interface TurnIssuerBindings {
  TURN_ENABLED?: string
  TURN_KEY_ID?: string
  TURN_KEY_API_TOKEN?: string
  TURN_IP_LIMITER: IssuanceLimiter
  TURN_ISSUER_LIMITER: IssuanceLimiter
}

const providerResponseSchema = v.object({
  iceServers: v.pipe(v.array(v.unknown()), v.maxLength(16))
})
const providerCredentialSchema = v.pipe(v.string(), v.nonEmpty(), v.maxLength(512))
const providerServerSchema = v.object({
  urls: v.pipe(v.array(v.string()), v.maxLength(16)),
  username: providerCredentialSchema,
  credential: providerCredentialSchema
})

export default {
  async fetch(request: Request, env: TurnIssuerBindings): Promise<Response> {
    const origin = request.headers.get('Origin')
    const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' })
    if (!origin || !BRUTAL_ORIGINS.has(origin)) return new Response(null, { status: 403, headers })
    headers.set('Access-Control-Allow-Origin', origin)

    const url = new URL(request.url)
    if (url.pathname !== '/ice' || url.search) return new Response(null, { status: 404, headers })
    if (request.method === 'OPTIONS') {
      headers.set('Access-Control-Allow-Methods', 'GET')
      return new Response(null, { status: 204, headers })
    }
    if (request.method !== 'GET') {
      headers.set('Allow', 'GET, OPTIONS')
      return new Response(null, { status: 405, headers })
    }

    const clientIP = request.headers.get('CF-Connecting-IP')
    if (!clientIP) return new Response(null, { status: 403, headers })

    const { TURN_KEY_ID: key, TURN_KEY_API_TOKEN: token } = env
    if (env.TURN_ENABLED !== 'on' || !key || !/^[a-z0-9]{32}$/i.test(key) || !token) {
      return new Response(null, { status: 503, headers })
    }

    try {
      const client = await env.TURN_IP_LIMITER.limit({ key: clientIP })
      const issuer =
        client.success && (await env.TURN_ISSUER_LIMITER.limit({ key: 'rooms' })).success
      if (!issuer) {
        headers.set('Retry-After', '60')
        return new Response(null, { status: 429, headers })
      }
    } catch {
      return new Response(null, { status: 503, headers })
    }

    try {
      const response = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${key}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ttl: TURN_CREDENTIAL_SECONDS }),
          redirect: 'error',
          signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
        }
      )
      if (!response.ok) return new Response(null, { status: 502, headers })
      const body: unknown = await response.json()
      const result = v.safeParse(providerResponseSchema, body)
      if (!result.success) return new Response(null, { status: 502, headers })

      const iceServers = result.output.iceServers.flatMap((entry) => {
        const server = v.safeParse(providerServerSchema, entry)
        if (!server.success) return []
        const urls = server.output.urls.filter((value) => CLOUDFLARE_TURN_URLS.has(value))
        return urls.length ? [{ ...server.output, urls }] : []
      })
      if (!iceServers.length) return new Response(null, { status: 502, headers })
      return Response.json({ iceServers }, { headers })
    } catch {
      return new Response(null, { status: 502, headers })
    }
  }
}
