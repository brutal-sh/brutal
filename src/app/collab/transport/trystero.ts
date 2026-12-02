import {
  getRelaySockets,
  joinRoom as joinTrysteroRoom,
  type MessageAction,
  type Room
} from '@trystero-p2p/mqtt'

import { COLLAB_APP_ID } from '@/constants'

import { fetchRoomRelayServers } from './ice'
import type { CollabAction, CollabMediaTransport, JoinCollabRoom } from './types'

/**
 * Trystero announces a newcomer to the room's brokers four times in its first 7.5 seconds, so
 * after those and a WebRTC handshake everyone already in the room has met it.
 */
const TRYSTERO_DISCOVERY_MS = 12_000
const STANDARD_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' }
]

type RoomBinding = (room: Room) => void

function trysteroMedia(
  activeRoom: () => Room | undefined,
  bind: (start: RoomBinding) => void
): CollabMediaTransport {
  return {
    addTrack(track, stream, peerId) {
      const room = activeRoom()
      if (room) void Promise.allSettled(room.addTrack(track, stream, { target: peerId }))
    },
    removeTrack(track, peerId) {
      activeRoom()?.removeTrack(track, { target: peerId })
    },
    replaceTrack(previous, next, peerId) {
      const room = activeRoom()
      if (room) void Promise.allSettled(room.replaceTrack(previous, next, { target: peerId }))
    },
    onPeerTrack(handler) {
      bind((room) => {
        room.onPeerTrack = (track, _stream, peerId) => handler(track, peerId)
      })
    },
    connection: (peerId) => activeRoom()?.getPeers()[peerId]
  }
}

/**
 * Whether any relay socket Trystero shares between this window's rooms is open. Its types leave
 * the sockets untyped, and MQTT's may wrap a WebSocket rather than be one.
 */
function relayOpen(): boolean {
  const sockets: unknown = getRelaySockets()
  if (!sockets || typeof sockets !== 'object') return false
  return Object.values(sockets).some(
    (socket: unknown) =>
      typeof socket === 'object' &&
      socket !== null &&
      'readyState' in socket &&
      socket.readyState === WebSocket.OPEN
  )
}

export const joinTrysteroCollabRoom: JoinCollabRoom = (roomId) => {
  const controller = new AbortController()
  const bindings: RoomBinding[] = []
  let room: Room | undefined

  function bind(start: RoomBinding) {
    if (controller.signal.aborted) return
    if (room) start(room)
    else bindings.push(start)
  }

  function start(relays: RTCIceServer[]) {
    if (controller.signal.aborted) return
    room = joinTrysteroRoom(
      { appId: COLLAB_APP_ID, rtcConfig: { iceServers: [...STANDARD_ICE_SERVERS, ...relays] } },
      roomId
    )
    for (const binding of bindings.splice(0)) binding(room)
  }

  const endpoint = import.meta.env.VITE_BRUTAL_TURN_CREDENTIALS_URL
  if (endpoint) {
    void fetchRoomRelayServers(endpoint, controller.signal)
      .then(start)
      .catch(() => {
        bindings.length = 0
        if (!controller.signal.aborted)
          console.error('[Collab] Could not start the room transport.')
      })
  } else {
    start([])
  }

  return {
    makeAction(namespace): CollabAction {
      let action: MessageAction<Uint8Array> | undefined
      bind((ready) => {
        action = ready.makeAction<Uint8Array>(namespace)
      })
      return [
        // Initial document state travels via step-one once a peer connects.
        (data, peerId) => {
          if (room) void action?.send(data, peerId ? { target: peerId } : {})
        },
        (handler) =>
          bind(() => {
            if (action)
              action.onMessage = (data, { peerId }) => handler(new Uint8Array(data), peerId)
          })
      ]
    },
    onPeerJoin(handler) {
      bind((ready) => {
        ready.onPeerJoin = handler
      })
    },
    onPeerLeave(handler) {
      bind((ready) => {
        ready.onPeerLeave = handler
      })
    },
    // Brokers are shared by every room this window joins; any one of them carries announcements.
    signalingConnected: () => room !== undefined && relayOpen(),
    discoveryMs: TRYSTERO_DISCOVERY_MS,
    media: trysteroMedia(() => room, bind),
    leave: async () => {
      controller.abort()
      bindings.length = 0
      const previous = room
      room = undefined
      await previous?.leave()
    }
  }
}
