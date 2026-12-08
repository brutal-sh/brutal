import { useEventListener, useRafFn, watchThrottled } from '@vueuse/core'
import type { createRendererFromJSON } from 'shaders/core'
import { onScopeDispose, watch } from 'vue'

import type { Editor, EditorState } from '@open-pencil/core'
import type { SkiaRenderer } from '@open-pencil/core/canvas'
import { getAxisAlignedWorldBounds, getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import Matrix, { type Mat3 } from '@open-pencil/scene-graph/matrix'
import type { Rect, Size, Vector } from '@open-pencil/scene-graph/primitives'
import {
  readShaderPaints,
  shaderOfPaint,
  nodeShaderFrameKey,
  fragmentShaderOf,
  type ShaderPreset
} from '@open-pencil/scene-graph/shaders'

import { shaderFrames } from '#vue/canvas/surface/shader/frames'
import { canDrawShaders } from '#vue/canvas/surface/shader/rasterizer'

import { createFragmentRenderer } from './fragment'

/** The longest side a playing shader is drawn at, however large it is on screen. */
const MAX_PLAY_EDGE = 1024
/**
 * How long a frame may spend drawing shaders and handing them to the canvas. A browser where
 * that is slow, such as Safari, which copies each WebGPU canvas into WebGL synchronously, draws
 * as many as fit and the rest on the next frames, in turn, rather than stalling every frame.
 */
const FRAME_BUDGET_MS = 8
/** The least time between frames where each frame is copied. */
const COPY_FRAME_MS = 1000 / 30
/** How often what is on screen is checked while the view moves. */
const VIEW_CHECK_MS = 200
/** How much a shader's size on screen may change before it is drawn at the new size. */
const RESIZE_FACTOR = 1.5

/** A shader playing on its own GPU canvas, shown wherever its image is painted. */
interface Player {
  preset: string
  nodeIds: Set<string>
  canvas: HTMLCanvasElement
  renderer:
    | ReturnType<typeof createRendererFromJSON>
    | ReturnType<typeof createFragmentRenderer>
    | null
  fragment: boolean
  worldToLocal?: Mat3
  pointer?: Vector
  timed: boolean
  logicalSize: Size
  /** Whether it is on screen, the only time it draws. */
  visible: boolean
  disposed: boolean
  /** The copy of its last frame shown, where frames are copied, closed when the next replaces it. */
  copied: ImageBitmap | null
  /** When it last drew, so its clock advances by the time since then however often it draws. */
  drawnAt: number
  /** How far its animation has run, in seconds, so a player that replaces it goes on from there. */
  elapsed: number
}

/** Bind input in logical shader coordinates. A stationary pointer-only fill can sleep. */
function needsShaderFrame(player: Player, world: Vector | undefined, delta: number): boolean {
  if (!player.worldToLocal) return true
  const center = { x: player.logicalSize.width / 2, y: player.logicalSize.height / 2 }
  const local = world && Matrix.mapPoint(player.worldToLocal, world)
  const target = local ? { x: local.x, y: player.logicalSize.height - local.y } : center
  const previous = player.pointer ?? center
  const dx = previous.x - target.x
  const dy = previous.y - target.y
  if (player.drawnAt && !player.timed && dx === 0 && dy === 0) return false
  // Pen eases a node's pointer in its own axes at five inverse seconds.
  const decay = Math.exp(-5 * delta)
  player.pointer =
    Math.abs(dx) + Math.abs(dy) < 0.01
      ? target
      : { x: target.x + dx * decay, y: target.y + dy * decay }
  return true
}

interface PageShader {
  worldToLocal?: Mat3
  preset: ShaderPreset
  nodeIds: Set<string>
  /** Where the layers that paint it are, on the page. */
  bounds: Rect[]
  size: { width: number; height: number }
}

/** Each image a shader paint on `pageId` shows, with its preset and the layers painting it. */
function shadersOnPage(editor: Editor, pageId: string, preview: boolean) {
  const found = new Map<string, PageShader>()
  for (const node of editor.graph.getAllNodes()) {
    if (readShaderPaints(node).length === 0 || !editor.graph.isDescendant(node.id, pageId)) continue
    for (const paint of [...node.fills, ...node.strokes]) {
      const shader = shaderOfPaint(node, paint)
      if (!shader || !paint.visible) continue
      const fragment = fragmentShaderOf(shader.preset)
      if (fragment && (fragment.error || !fragment.source.trim())) continue
      const pointer = !!fragment && /@mouse\b/.test(fragment.source)
      if (!preview && !pointer && (!fragment || !/@time\b/.test(fragment.source))) continue
      const key = pointer ? nodeShaderFrameKey(shader.image, node.id) : shader.image
      const entry = found.get(key) ?? {
        worldToLocal: pointer
          ? (Matrix.invert(getWorldMatrix(node, editor.graph)) ?? undefined)
          : undefined,
        preset: shader.preset,
        nodeIds: new Set<string>(),
        bounds: [],
        size: { width: node.width, height: node.height }
      }
      entry.nodeIds.add(node.id)
      entry.bounds.push(getAxisAlignedWorldBounds(node, editor.graph))
      found.set(key, entry)
    }
  }
  return found
}

/**
 * Plays visible shader paints in preview and time- or pointer-driven GLSL in the editor.
 * GPU frames replace their still image while preserving the canvas's masks and clipping;
 * offscreen shaders pause, and unsupported renderers retain their saved still frame.
 */
export function useShaderPlayback(options: {
  editor: Editor
  getRenderer: () => SkiaRenderer | null
  /** The view this canvas draws: its pan, zoom, page, and whether it previews. */
  getView: () => Pick<EditorState, 'panX' | 'panY' | 'zoom' | 'currentPageId' | 'play'>
  getCanvas: () => HTMLCanvasElement | null
  getViewport: () => { width: number; height: number }
  markDirty: () => void
}) {
  const { editor, getRenderer, getView, getViewport, markDirty } = options
  let clientPointer: Vector | undefined
  let waitingForPointer = false
  useEventListener(
    'pointermove',
    (event: PointerEvent) => {
      clientPointer = { x: event.clientX, y: event.clientY }
      if (waitingForPointer) wake()
    },
    { passive: true }
  )

  function worldPointer(): Vector | undefined {
    const canvas = options.getCanvas()
    if (!clientPointer || !canvas) return undefined
    const rect = canvas.getBoundingClientRect()
    const { panX, panY, zoom } = getView()
    return {
      x: (clientPointer.x - rect.left - panX) / zoom,
      y: (clientPointer.y - rect.top - panY) / zoom
    }
  }
  const frames = shaderFrames(editor)
  const players = new Map<string, Player>()
  /** Players starting at a new size beside the ones they replace, by image. */
  const replacing = new Map<string, Player>()
  /**
   * Sizes a replacement failed to start at, by image, with the preset it was for. The player it
   * would have replaced plays on, and no replacement is tried again near that size until the
   * preset changes or the view moves well away from it.
   */
  const failedSizes = new Map<string, { preset: string; size: Size; logicalSize: Size }>()
  /** Shaders that failed to start, by the preset that failed, which are not tried again. */
  const failed = new Map<string, string>()
  /** Renderers to let go of once the frame being drawn is done with them. */
  const retired: Player[] = []
  let last = 0
  let stepping = false
  /** Where the next frame starts drawing, when the last one ran out of time. */
  let turn = 0
  /** Whether this browser needs each frame copied before the canvas can show it. */
  let copyFrames = false

  function wake() {
    if (waitingForPointer) {
      // Sleeping ends when input or the view changes; ease from the last visible position.
      const now = performance.now()
      for (const player of players.values()) {
        if (player.drawnAt && !player.timed) player.drawnAt = now
      }
      waitingForPointer = false
    }
    resume()
  }

  function release() {
    for (const player of retired.splice(0)) {
      player.renderer?.dispose()
      player.copied?.close()
    }
  }

  function stop(hash: string) {
    failedSizes.delete(hash)
    const replacement = replacing.get(hash)
    if (replacement) {
      replacement.disposed = true
      replacing.delete(hash)
    }
    const player = players.get(hash)
    if (!player) return
    player.disposed = true
    players.delete(hash)
    getRenderer()?.setLiveImage(hash, null, player.nodeIds)
    retired.push(player)
    if (!stepping) release()
  }

  /** How many pixels a shader painted over `bounds` covers on screen, at most. */
  function screenSize(bounds: Rect[]): { width: number; height: number } {
    const scale = getView().zoom * (window.devicePixelRatio || 1)
    const width = Math.max(...bounds.map((rect) => rect.width)) * scale
    const height = Math.max(...bounds.map((rect) => rect.height)) * scale
    const fit = Math.min(1, MAX_PLAY_EDGE / Math.max(width, height, 1))
    return {
      width: Math.max(1, Math.round(width * fit)),
      height: Math.max(1, Math.round(height * fit))
    }
  }

  function onScreen(bounds: Rect[]): boolean {
    const { panX, panY, zoom } = getView()
    const view = getViewport()
    return bounds.some(
      (rect) =>
        rect.x * zoom + panX < view.width &&
        (rect.x + rect.width) * zoom + panX > 0 &&
        rect.y * zoom + panY < view.height &&
        (rect.y + rect.height) * zoom + panY > 0
    )
  }

  /**
   * Starts playing `hash`'s shader at `size`. A player that `replaces` one already playing, at
   * another size, starts beside it: the old one keeps drawing until the new one is ready, and the
   * new one takes over at the same point in the animation, so a zoom neither flashes the still
   * frame nor starts the animation over.
   */
  async function start(
    hash: string,
    preset: ShaderPreset,
    size: { width: number; height: number },
    logicalSize: { width: number; height: number },
    replaces?: Player
  ) {
    const canvas = document.createElement('canvas')
    // The renderer sizes its buffer at the device pixel ratio itself.
    const fragment = fragmentShaderOf(preset)
    const ratio = fragment ? 1 : window.devicePixelRatio || 1
    canvas.width = Math.max(1, Math.round(size.width / ratio))
    canvas.height = Math.max(1, Math.round(size.height / ratio))
    const player: Player = {
      preset: JSON.stringify(preset),
      nodeIds: new Set(),
      canvas,
      renderer: null,
      fragment: fragment !== null,
      timed: !fragment || /@time\b/.test(fragment.source),
      logicalSize,
      visible: true,
      disposed: false,
      copied: null,
      drawnAt: 0,
      elapsed: 0
    }
    if (replaces) replacing.set(hash, player)
    else players.set(hash, player)
    // Read through a call: the player may be stopped while the library loads.
    const stopped = () => player.disposed
    let renderer: Player['renderer'] = null
    try {
      if (stopped()) return
      renderer = fragment
        ? createFragmentRenderer(fragment, logicalSize)
        : (await import('shaders/core')).createRendererFromJSON(structuredClone(preset))
      await renderer.initialize(canvas)
    } catch (error) {
      // A shader that cannot play keeps its still frame until its preset changes. A newer
      // player that replaced this one while it started is left alone.
      console.warn('Could not play a shader', error)
      renderer?.dispose()
      // A replacement that fails leaves the player it would have replaced playing.
      if (replacing.get(hash) === player) {
        replacing.delete(hash)
        failedSizes.set(hash, { preset: player.preset, size, logicalSize })
      } else if (players.get(hash) === player) {
        stop(hash)
        failed.set(hash, player.preset)
      }
      return
    }
    if (stopped()) {
      renderer.dispose()
      return
    }
    player.renderer = renderer
    if (replacing.get(hash) !== player) {
      wake()
      return
    }
    replacing.delete(hash)
    const previous = players.get(hash)
    // The one it replaces may have stopped meanwhile, as when preview ended; then so does this.
    if (!previous || previous !== replaces) {
      player.disposed = true
      retired.push(player)
      if (!stepping) release()
      return
    }
    player.worldToLocal = previous.worldToLocal
    player.pointer = previous.pointer
    player.nodeIds = previous.nodeIds
    player.visible = previous.visible
    // The old player kept drawing while this one started, so it takes over from there.
    player.elapsed = previous.elapsed
    players.set(hash, player)
    wake()
    // Its frame replaces the old one's at the next draw, so the canvas never shows the still.
    previous.disposed = true
    retired.push(previous)
    if (!stepping) release()
  }

  /** Whether `size` is far enough from `from`, in pixels, to draw at again. */
  function differs(from: number, size: { width: number; height: number }) {
    const factor = size.width / Math.max(1, from)
    return factor > RESIZE_FACTOR || factor < 1 / RESIZE_FACTOR
  }

  function resized(player: Player, size: Size, logicalSize: Size) {
    if (player.fragment)
      return (
        player.logicalSize.width !== logicalSize.width ||
        player.logicalSize.height !== logicalSize.height ||
        differs(player.canvas.width, size)
      )
    return differs(player.canvas.width * (window.devicePixelRatio || 1), size)
  }

  /** Whether a replacement for `hash` failed at about `size`, for the preset it plays now. */
  function failedNear(hash: string, preset: string, size: Size, logicalSize: Size) {
    const failure = failedSizes.get(hash)
    if (!failure) return false
    if (
      failure.preset === preset &&
      failure.logicalSize.width === logicalSize.width &&
      failure.logicalSize.height === logicalSize.height &&
      !differs(failure.size.width, size)
    )
      return true
    failedSizes.delete(hash)
    return false
  }

  function sync() {
    const view = getView()
    const playing = view.play !== null
    const wanted = shadersOnPage(editor, view.currentPageId, playing)
    for (const [hash, player] of players) {
      const shader = wanted.get(hash)
      if (!shader || JSON.stringify(shader.preset) !== player.preset) stop(hash)
    }
    for (const [hash, shader] of wanted) {
      if (!fragmentShaderOf(shader.preset) && !canDrawShaders()) continue
      if (failed.get(hash) !== JSON.stringify(shader.preset)) failed.delete(hash)
      const visible = onScreen(shader.bounds)
      const size = screenSize(shader.bounds)
      const existing = players.get(hash)
      if (
        existing &&
        visible &&
        !replacing.has(hash) &&
        resized(existing, size, shader.size) &&
        !failedNear(hash, existing.preset, size, shader.size)
      ) {
        void start(hash, shader.preset, size, shader.size, existing)
      }
      if (!players.has(hash) && visible && !failed.has(hash))
        void start(hash, shader.preset, size, shader.size)
      const player = players.get(hash)
      if (!player) continue
      player.nodeIds = shader.nodeIds
      player.worldToLocal = shader.worldToLocal
      player.visible = visible
    }
    if (players.size > 0) wake()
    else {
      pause()
      last = 0
    }
  }

  const { pause, resume } = useRafFn(
    ({ timestamp }) => {
      if (stepping || (copyFrames && last !== 0 && timestamp - last < COPY_FRAME_MS)) return
      last = timestamp
      stepping = true
      void step(timestamp).finally(() => {
        stepping = false
        release()
      })
    },
    { immediate: false }
  )

  /**
   * Draws every visible shader and shows its frame. The WebGPU canvas itself is uploaded right
   * after drawing, in the same task, since it keeps its frame only until that task ends. A
   * browser that cannot upload a WebGPU canvas gets a copy of each frame instead, which costs a
   * readback, so frames then come at most every `COPY_FRAME_MS`.
   */
  async function step(now: number) {
    const renderer = getRenderer()
    if (!renderer) return
    const copies: Promise<{
      hash: string
      player: Player
      frame: ImageBitmap
    }>[] = []
    let drew = false
    const drawing = [...players].filter(([, player]) => player.visible && player.renderer)
    const input = clientPointer
    const world = drawing.some(([, p]) => p.worldToLocal) ? worldPointer() : undefined
    const started = performance.now()
    for (let index = 0; index < drawing.length; index++) {
      const [hash, player] = drawing[(turn + index) % drawing.length]
      // A player's first frame jumps to where the one it replaced had got to.
      const delta =
        player.drawnAt === 0 ? player.elapsed : Math.max(0, (now - player.drawnAt) / 1000)
      if (!needsShaderFrame(player, world, delta)) continue
      if (player.drawnAt !== 0) player.elapsed += delta
      player.drawnAt = now
      await player.renderer?.renderFrame({
        deltaSeconds: delta,
        pointer: player.pointer,
        waitForGpu: false
      })
      if (player.disposed) continue
      // Preview's islands draw their shader layers from this frame, in this same task.
      frames.publish(hash, player.canvas)
      if (!copyFrames && uploads(renderer, hash, player)) drew = true
      else {
        copyFrames = true
        copies.push(
          createImageBitmap(player.canvas).then((frame) => ({
            hash,
            player,
            frame
          }))
        )
      }
      // The next frame starts with the shaders this one had no time for.
      if (performance.now() - started > FRAME_BUDGET_MS) {
        turn = (turn + index + 1) % drawing.length
        break
      }
    }
    for (const { hash, player, frame } of await Promise.all(copies)) {
      if (player.disposed) {
        frame.close()
        continue
      }
      renderer.setLiveImage(hash, frame, player.nodeIds)
      player.copied?.close()
      player.copied = frame
      drew = true
    }
    if (drew) markDirty()
    else if (
      clientPointer === input &&
      drawing.length &&
      drawing.every(([, p]) => p.worldToLocal && !p.timed)
    ) {
      waitingForPointer = true
      pause()
    }
  }

  /** Whether the canvas shows `player`'s WebGPU canvas uploaded as it is. */
  function uploads(renderer: SkiaRenderer, hash: string, player: Player): boolean {
    try {
      return renderer.setLiveImage(hash, player.canvas, player.nodeIds)
    } catch {
      return false
    }
  }

  watch(() => [getView().play !== null, getView().currentPageId, editor.state.sceneVersion], sync, {
    immediate: true
  })
  // The view moving or the canvas resizing, as it does when preview hides the panels, changes
  // what is on screen.
  watchThrottled(
    () => [
      getView().panX,
      getView().panY,
      getView().zoom,
      getViewport().width,
      getViewport().height
    ],
    sync,
    { throttle: VIEW_CHECK_MS }
  )

  onScopeDispose(() => {
    pause()
    for (const hash of Array.from(players.keys())) stop(hash)
    release()
  })
}
