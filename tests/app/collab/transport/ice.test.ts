import { expect, spyOn, test } from 'bun:test'

import { fetchRoomRelayServers } from '@/app/collab/transport/ice'

const endpoint = 'https://rooms.example.test/ice'
const relay = {
  urls: ['turn:relay.example.test:3478', 'turns:relay.example.test:443?transport=tcp'],
  username: 'short-lived-test-user',
  credential: 'short-lived-test-password'
}

test('uses only authenticated TURN entries returned by the broker', async () => {
  const fetch = spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({ iceServers: [{ urls: 'stun:ignored.example.test:3478' }, relay] })
  )
  try {
    const signal = new AbortController().signal
    expect(await fetchRoomRelayServers(endpoint, signal)).toEqual([relay])
    expect(fetch).toHaveBeenCalledWith(
      new URL(endpoint),
      expect.objectContaining({ credentials: 'omit', cache: 'no-store', redirect: 'error' })
    )
  } finally {
    fetch.mockRestore()
  }
})

test('falls back to direct connectivity when credentials cannot be used', async () => {
  const fetch = spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({ iceServers: [{ urls: 'turn:relay.example.test', username: 'no-password' }] })
  )
  try {
    const signal = new AbortController().signal
    expect(await fetchRoomRelayServers('http://rooms.example.test/ice', signal)).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
    expect(await fetchRoomRelayServers(endpoint, signal)).toEqual([])
    fetch.mockRejectedValue(new Error('Broker unavailable'))
    expect(await fetchRoomRelayServers(endpoint, signal)).toEqual([])
  } finally {
    fetch.mockRestore()
  }
})
