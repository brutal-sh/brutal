import { afterEach, expect, spyOn, test } from 'bun:test'

import { verifyRoomsRelay } from '#release/rooms/verify-relay'

const site = 'https://brutal.example.test'
const room = `${site}/rooms/beta32proof/`
const endpoint = 'https://rooms-issuer.example.test/ice'
const issuerOrigin = new URL(endpoint).origin
const desktop = 'tauri://localhost'
const relay = {
  urls: ['turns:turn.example.test:443?transport=tcp'],
  username: 'disposable-test-username',
  credential: 'disposable-test-credential'
}
let network: ReturnType<typeof spyOn<typeof globalThis, 'fetch'>> | undefined

afterEach(() => {
  network?.mockRestore()
})

function roomPage(allowedOrigin = issuerOrigin) {
  return new Response(null, {
    headers: {
      'Content-Security-Policy': `default-src 'self'; connect-src 'self' ${allowedOrigin}`
    }
  })
}

function issuerReply(origin: string, cache = 'no-store', body: unknown = { iceServers: [relay] }) {
  return Response.json(body, {
    headers: { 'Access-Control-Allow-Origin': origin, 'Cache-Control': cache }
  })
}

test('checks the room policy and both credential requests without returning credential values', async () => {
  network = spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(roomPage())
    .mockResolvedValueOnce(issuerReply(site))
    .mockResolvedValueOnce(issuerReply(desktop))

  expect(await verifyRoomsRelay(room, endpoint)).toEqual({
    issuerOrigin,
    checkedOrigins: [
      { origin: site, usableTurnServers: 1 },
      { origin: desktop, usableTurnServers: 1 }
    ]
  })
  const requests = network.mock.calls.map(([url, init]) => [String(url), init])
  expect(requests).toEqual([
    [room, expect.objectContaining({ redirect: 'error', credentials: 'omit' })],
    [endpoint, expect.objectContaining({ headers: { Origin: site }, redirect: 'error' })],
    [endpoint, expect.objectContaining({ headers: { Origin: desktop }, redirect: 'error' })]
  ])
})

test('stops before issuing credentials when the deployed page omits the issuer', async () => {
  network = spyOn(globalThis, 'fetch').mockResolvedValueOnce(roomPage())
  await expect(verifyRoomsRelay(room, 'https://different-issuer.example.test/ice')).rejects.toThrow(
    'Public Rooms connect-src is missing'
  )
  expect(network).toHaveBeenCalledTimes(1)
})

test.each([
  ['disabled issuer', () => new Response(null, { status: 503 }), 'returned HTTP 503'],
  ['wrong desktop CORS', () => issuerReply(site), 'did not return the matching CORS origin'],
  ['cacheable response', () => issuerReply(desktop, 'public'), 'must send Cache-Control: no-store'],
  [
    'STUN only',
    () =>
      issuerReply(desktop, 'no-store', { iceServers: [{ ...relay, urls: 'stun:example.test' }] }),
    'returned no usable TURN servers'
  ]
])('fails when the desktop receives %s', async (_case, failure, problem) => {
  network = spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(roomPage())
    .mockResolvedValueOnce(issuerReply(site))
    .mockResolvedValueOnce(failure())
  await expect(verifyRoomsRelay(room, endpoint)).rejects.toThrow(
    `Rooms credential endpoint for ${desktop} ${problem}`
  )
})
