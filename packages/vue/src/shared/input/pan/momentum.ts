import type { Editor } from '@open-pencil/core'

import { createRafScheduler } from '#vue/shared/input/raf-scheduler'

const RELEASE_WINDOW_MS = 90
const DECAY_TIME_MS = 64
const MAX_SPEED = 2.4
const STOP_SPEED = 0.045

/** Continue a direct pan briefly after release, using screen pixels and elapsed time. */
export function createPanMomentum(editor: Editor, enabled: () => boolean) {
  type Sample = { x: number; y: number; time: number }
  let previous: Sample | undefined
  let latest: Sample | undefined
  let motion: {
    vx: number
    vy: number
    elapsedAt: number
    x: number
    y: number
    zoom: number
  } | null = null

  const frame = createRafScheduler(advance)

  function cancel() {
    previous = latest = undefined
    frame.cancel()
    if (!motion) return
    motion = null
    if (editor.state.navigation.phase === 'momentum') {
      editor.setNavigationPhase('idle')
      editor.requestRepaint()
    }
  }

  function sample(x: number, y: number, time: number) {
    if (!enabled()) return
    if (latest?.x === x && latest.y === y) return
    previous = latest
    latest = { x, y, time }
  }

  function advance() {
    const current = motion
    const state = editor.state
    if (!current) return
    if (
      !enabled() ||
      state.navigation.phase !== 'momentum' ||
      state.zoom !== current.zoom ||
      state.panX !== current.x ||
      state.panY !== current.y
    ) {
      cancel()
      return
    }

    const now = performance.now()
    const elapsed = now - current.elapsedAt
    const decay = Math.exp(-elapsed / DECAY_TIME_MS)
    const travel = (1 - decay) * DECAY_TIME_MS
    editor.pan(current.vx * travel, current.vy * travel)
    current.x = state.panX
    current.y = state.panY
    current.elapsedAt = now
    current.vx *= decay
    current.vy *= decay
    if (Math.hypot(current.vx, current.vy) > STOP_SPEED) frame.schedule()
    else cancel()
  }

  function release() {
    const now = performance.now()
    const from = previous
    const to = latest
    cancel()
    if (!enabled() || !from || !to || now - to.time > RELEASE_WINDOW_MS) return

    const elapsed = Math.max(to.time - from.time, now - from.time, 1)
    const vx = (to.x - from.x) / elapsed
    const vy = (to.y - from.y) / elapsed
    const speed = Math.hypot(vx, vy)
    if (speed <= STOP_SPEED) return

    const state = editor.state
    const scale = Math.min(1, MAX_SPEED / speed)
    motion = {
      vx: vx * scale,
      vy: vy * scale,
      elapsedAt: now,
      x: state.panX,
      y: state.panY,
      zoom: state.zoom
    }
    editor.setNavigationPhase('momentum')
    frame.schedule()
  }

  return { sample, release, cancel }
}
