import { useEventListener } from '@vueuse/core'

import type { SkiaRenderer } from '@open-pencil/core/canvas'
import { createSceneGeometry, type ViewportTransform } from '@open-pencil/core/geometry'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import Matrix from '@open-pencil/scene-graph/matrix'
import type { Size, Vector } from '@open-pencil/scene-graph/primitives'
import { fragmentMotionInputs } from '@open-pencil/scene-graph/shaders'

import { needsShaderFrame, type ShaderPointerState } from './pointer'

const FRAME_INTERVAL = 1000 / 30
const MAX_SOURCES = 64

type Sample = NonNullable<SkiaRenderer['backdropMotion']>
type Motion = ReturnType<Sample>
type Inputs = ReturnType<typeof fragmentMotionInputs>

interface Frame {
  canvas: HTMLCanvasElement
  view: ViewportTransform
  viewport: Size
  timestamp?: number
  worldPointer?: Vector
  geometry?: ReturnType<typeof createSceneGeometry>
  timed: boolean
  hasPointer: boolean
  movingPointer: boolean
}

interface Player {
  elapsed: number
  seenFrame: number
  timeFrame: number
  timedAt: number
  pointerFrame: number
  movingPointer: boolean
  pointer: ShaderPointerState
}

function onScreen(
  graph: SceneGraph,
  node: SceneNode,
  { view, viewport }: Frame,
  geometry: NonNullable<Frame['geometry']>
) {
  const { panX, panY, zoom } = view
  let left = -panX / zoom
  let top = -panY / zoom
  let right = (viewport.width - panX) / zoom
  let bottom = (viewport.height - panY) / zoom
  return !graph.closest(node.id, (ancestor) => {
    if (!ancestor.visible || ancestor.opacity <= 0) return true
    if (ancestor.id !== node.id && !ancestor.clipsContent) return false
    const { x, y, width, height } = geometry.bounds(ancestor)
    left = Math.max(left, x)
    top = Math.max(top, y)
    right = Math.min(right, x + width)
    bottom = Math.min(bottom, y + height)
    return left >= right || top >= bottom
  })
}

function output(inputs: Inputs, player?: Player): Motion {
  return {
    time: inputs.time ? player?.elapsed : undefined,
    pointer: inputs.pointer ? player?.pointer.pointer : undefined
  }
}

/** Share motion inputs between prefix replays and normal painting in the same frame. */
export function createBackdropMotion(markDirty: () => void, isSuspended: () => boolean) {
  const sources = new Map<string, Inputs>()
  const players = new Map<string, Player>()
  let graph: SceneGraph | undefined
  let frame: Frame | undefined
  let frameId = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let pointer: Vector | undefined
  let pointerVisible = false
  let removeDeleted: (() => void) | undefined
  let removePointerListener: (() => void) | undefined
  let removeVisibilityListener: (() => void) | undefined

  function pause() {
    clearTimeout(timer)
    timer = undefined
    pointerVisible = false
    // Break the sequence so parked players keep their elapsed time on the next frame.
    frameId++
  }

  function listenForVisibility(document: Document) {
    removeVisibilityListener ??= useEventListener(document, 'visibilitychange', () => {
      pause()
      if (document.visibilityState === 'visible' && !isSuspended()) markDirty()
    })
  }

  function reset() {
    pause()
    removeDeleted?.()
    removeDeleted = undefined
    removePointerListener?.()
    removePointerListener = undefined
    removeVisibilityListener?.()
    removeVisibilityListener = undefined
    players.clear()
    pointer = undefined
  }

  function begin(
    nextGraph: SceneGraph,
    canvas: HTMLCanvasElement,
    view: ViewportTransform,
    viewport: Size
  ) {
    if (graph !== nextGraph) {
      reset()
      graph = nextGraph
    }
    frameId++
    frame = { canvas, view, viewport, timed: false, hasPointer: false, movingPointer: false }
  }

  function end() {
    if (!frame) return
    const { canvas, timed, hasPointer, movingPointer, timestamp } = frame
    frame = undefined
    pointerVisible = hasPointer
    const document = canvas.ownerDocument
    if (hasPointer) {
      removePointerListener ??= useEventListener(
        document,
        'pointermove',
        (event) => {
          pointer = { x: event.clientX, y: event.clientY }
          if (pointerVisible && document.visibilityState === 'visible' && !isSuspended())
            markDirty()
        },
        { passive: true }
      )
    }
    clearTimeout(timer)
    timer = undefined
    if (!timed && !movingPointer) return
    // The usual canvas scheduler owns presentation. Queue only an additional motion frame.
    const delay = Math.max(0, FRAME_INTERVAL - (performance.now() - (timestamp ?? 0)))
    timer = setTimeout(() => {
      timer = undefined
      if (document.visibilityState === 'visible' && !isSuspended()) markDirty()
      else pause()
    }, delay)
  }

  function advanceClock(player: Player, timestamp: number) {
    if (player.timeFrame === frameId) return
    if (player.timeFrame === frameId - 1) player.elapsed += (timestamp - player.timedAt) / 1000
    player.timeFrame = frameId
    player.timedAt = timestamp
  }

  function advancePointer(
    player: Player,
    node: SceneNode,
    current: Frame,
    geometry: NonNullable<Frame['geometry']>,
    timestamp: number
  ) {
    if (player.pointerFrame === frameId) return
    player.pointerFrame = frameId
    const state = player.pointer
    state.logicalSize = node
    state.worldToLocal = Matrix.invert(geometry.worldMatrix(node)) ?? undefined
    if (!state.worldToLocal) {
      player.movingPointer = false
      return
    }
    if (pointer && !current.worldPointer) {
      const bounds = current.canvas.getBoundingClientRect()
      const { panX, panY, zoom } = current.view
      current.worldPointer = {
        x: (pointer.x - bounds.left - panX) / zoom,
        y: (pointer.y - bounds.top - panY) / zoom
      }
    }
    const delta = state.drawnAt ? (timestamp - state.drawnAt) / 1000 : 0
    player.movingPointer = needsShaderFrame(state, current.worldPointer, delta)
    state.drawnAt = timestamp
  }

  function getInputs(shader: Parameters<Sample>[3]): Inputs {
    let inputs = sources.get(shader.source)
    if (!inputs) {
      inputs = fragmentMotionInputs(shader)
      if (sources.size >= MAX_SOURCES) sources.clear()
      sources.set(shader.source, inputs)
    }
    return inputs
  }

  function scheduleMotion(current: Frame, inputs: Inputs, player: Player) {
    current.timed ||= inputs.time
    current.hasPointer ||= inputs.pointer
    current.movingPointer ||= inputs.pointer && player.movingPointer
  }

  const sample: Sample = (sourceGraph, node, overlays, shader) => {
    const current = frame
    if (!current || graph !== sourceGraph) return {}
    const inputs = getInputs(shader)
    if (!inputs.time && !inputs.pointer) return {}
    let player = players.get(node.id)
    const document = current.canvas.ownerDocument
    if (!overlays.backdropReplay) listenForVisibility(document)
    if (document.visibilityState !== 'visible') return output(inputs, player)

    const geometry = (current.geometry ??= createSceneGeometry(
      sourceGraph,
      overlays.rotationPreview
    ))
    const timestamp = (current.timestamp ??= performance.now())
    if (player?.seenFrame !== frameId) {
      if (!onScreen(sourceGraph, node, current, geometry)) return output(inputs, player)

      removeDeleted ??= sourceGraph.onNodeEvents({ deleted: (id) => players.delete(id) })
      if (!player) {
        player = {
          elapsed: 0,
          seenFrame: 0,
          timeFrame: 0,
          timedAt: timestamp,
          pointerFrame: 0,
          movingPointer: false,
          pointer: { logicalSize: node, timed: false, drawnAt: 0 }
        }
        players.set(node.id, player)
      }
      if (player.seenFrame !== frameId - 1) player.pointer.drawnAt = 0
      player.seenFrame = frameId
    }

    if (inputs.time) advanceClock(player, timestamp)
    if (inputs.pointer) advancePointer(player, node, current, geometry, timestamp)
    if (!overlays.backdropReplay) scheduleMotion(current, inputs, player)
    return output(inputs, player)
  }

  return { begin, end, sample, pause, destroy: reset }
}
