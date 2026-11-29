import { expect, spyOn, test } from 'bun:test'

import worker from '#cloud/runtime/cloudflare/rooms-turn'

const site = 'https://brutal.sh'
const desktop = 'tauri://localhost'
const endpoint = 'https://rooms-relay.example.test/ice'
const issuedRelay = {
  urls: ['turns:turn.cloudflare.com:443?transport=tcp'],
  username: 'issued-test-username',
  credential: 'issued-test-credential'
}

function limiter(success = true) {
  return { limit: async (_options: { key: string }) => ({ success }) }
}

const environment = {
  TURN_ENABLED: 'on',
  TURN_KEY_ID: 'a'.repeat(32),
  TURN_KEY_API_TOKEN: 'synthetic-key-for-local-test',
  TURN_IP_LIMITER: limiter(),
  TURN_ISSUER_LIMITER: limiter()
}

function request(origin: string, method = 'GET', path = endpoint) {
  return new Request(path, {
    method,
    headers: { Origin: origin, 'CF-Connecting-IP': '192.0.2.42' }
  })
}

test('issues only the canonical temporary TURN credentials for Brutal web and desktop', async () => {
  const successfulProviderResponse = () =>
    Response.json(
      {
        iceServers: [
          { urls: ['stun:stun.cloudflare.com:3478'] },
          {
            ...issuedRelay,
            urls: [
              ...issuedRelay.urls,
              'turn:turn.cloudflare.com:53?transport=tcp',
              'turn:unrelated.example.test:443'
            ],
            extra: 'discarded-upstream-field'
          }
        ]
      },
      { status: 201 }
    )
  const upstream = spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(successfulProviderResponse())
    .mockResolvedValueOnce(successfulProviderResponse())
  try {
    for (const origin of [site, desktop]) {
      const response = await worker.fetch(request(origin), environment)
      expect(response.status).toBe(200)
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin)
      expect(response.headers.get('Cache-Control')).toBe('no-store')
      expect(await response.json()).toEqual({ iceServers: [issuedRelay] })
    }
    expect(upstream).toHaveBeenCalledWith(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${environment.TURN_KEY_ID}/credentials/generate-ice-servers`,
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        headers: expect.objectContaining({
          Authorization: `Bearer ${environment.TURN_KEY_API_TOKEN}`
        }),
        body: JSON.stringify({ ttl: 14_400 })
      })
    )
  } finally {
    upstream.mockRestore()
  }
})

test('denied, unavailable and limited requests never call the provider', async () => {
  const upstream = spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 500 }))
  try {
    const cases = [
      [request('https://other.example.test'), environment, 403],
      [request(site, 'POST'), environment, 405],
      [request(site, 'GET', endpoint + '?ttl=3600'), environment, 404],
      [new Request(endpoint, { headers: { Origin: site } }), environment, 403],
      [request(site), { ...environment, TURN_ENABLED: 'off' }, 503],
      [request(site), { ...environment, TURN_KEY_API_TOKEN: undefined }, 503],
      [request(site), { ...environment, TURN_IP_LIMITER: limiter(false) }, 429],
      [request(site), { ...environment, TURN_ISSUER_LIMITER: limiter(false) }, 429],
      [request(desktop, 'OPTIONS'), environment, 204]
    ] as const
    for (const [incoming, env, status] of cases) {
      const response = await worker.fetch(incoming, env)
      expect(response.status).toBe(status)
      expect(response.headers.get('Cache-Control')).toBe('no-store')
    }
    expect(upstream).not.toHaveBeenCalled()
  } finally {
    upstream.mockRestore()
  }
})

test('hides upstream failures and rejects a reply with no authorized relay URL', async () => {
  const upstream = spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({ cause: 'private-provider-message' }, { status: 500 })
  )
  try {
    const failed = await worker.fetch(request(site), environment)
    expect(failed.status).toBe(502)
    expect(await failed.text()).not.toContain('private-provider-message')
    upstream.mockResolvedValue(
      Response.json({ iceServers: [{ urls: 'turn:unrelated.example.test:443' }] })
    )
    expect((await worker.fetch(request(site), environment)).status).toBe(502)
  } finally {
    upstream.mockRestore()
  }
})
