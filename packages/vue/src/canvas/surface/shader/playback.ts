import { useEventListener, useRafFn, watchThrottled } from '@vueuse/core'
import type { createRendererFromJSON } from 'shaders/core'
import { onScopeDispose, watch } from 'vue'

import type { Editor, EditorState } from '@open-pencil/core'
import { rasterizeShaderShape, type SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds, getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import Matrix, { type Mat3 } from '@open-pencil/scene-graph/matrix'
import type { Rect, Size, Vector } from '@open-pencil/scene-graph/primitives'
import {
  readShaderPaints,
  shaderOfPaint,
  nodeShaderFrameKey,
  fragmentShaderOf,
  shaderShapeKey,
  shaderUsesShapeDistance,
  type FragmentShader,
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
  shapeKey?: string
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
  // The replacement's first delta synchronizes its clock. Pointer easing resumes next frame.
  const decay = player.drawnAt === 0 ? 1 : Math.exp(-5 * delta)
  player.pointer =
    Math.abs(dx) + Math.abs(dy) < 0.01
      ? target
      : { x: target.x + dx * decay, y: target.y + dy * decay }
  return true
}

interface PageShader {
  worldToLocal?: Mat3
  preset: ShaderPreset
  shape?: { node: SceneNode; key: string }
  nodeIds: Set<string>
  /** Where the layers that paint it are, on the page. */
  bounds: Rect[]
  size: { width: number; height: number }
}

function playbackInputs(fragment: FragmentShader | null, preview: boolean) {
  const source = fragment?.source ?? ''
  if (fragment && (fragment.error || !source.trim())) return null
  const pointer = /@mouse\b/.test(source)
  if (!preview && !pointer && !/@time\b/.test(source)) return null
  return { pointer, usesShape: fragment && shaderUsesShapeDistance(fragment) }
}

/** Each image a shader paint on `pageId` shows, with its preset and the layers painting it. */
function shadersOnPage(editor: Editor, pageId: string, preview: boolean) {
  const found = new Map<string, PageShader>()
  const { graph } = editor
  for (const node of graph.getAllNodes()) {
    if (readShaderPaints(node).length === 0 || !graph.isDescendant(node.id, pageId)) continue
    let shape: PageShader['shape']
    for (const paint of [...node.fills, ...node.strokes]) {
      const shader = shaderOfPaint(node, paint)
      if (!shader || !paint.visible) continue
      const inputs = playbackInputs(fragmentShaderOf(shader.preset), preview)
      if (!inputs) continue
      const { pointer, usesShape } = inputs
      if (usesShape) shape ??= { node, key: shaderShapeKey(node, graph) }
      const key = pointer || usesShape ? nodeShaderFrameKey(shader.image, node.id) : shader.image
      const entry = found.get(key) ?? {
        worldToLocal: pointer
          ? (Matrix.invert(getWorldMatrix(node, graph)) ?? undefined)
          : undefined,
        preset: shader.preset,
        shape: usesShape ? shape : undefined,
        nodeIds: new Set<string>(),
        bounds: [],
        size: { width: node.width, height: node.height }
      }
      entry.nodeIds.add(node.id)
      entry.bounds.push(getAxisAlignedWorldBounds(node, graph))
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
  /** Players starting beside the ones they replace for a different size or geometry. */
  const replacing = new Map<string, Player>()
  type ShaderIdentity = Pick<Player, 'preset' | 'shapeKey'>
  /**
   * A failed replacement leaves its previous player drawing. Retry after the shader or
   * geometry changes, or after the view moves well away from the failed size.
   */
  const failedSizes = new Map<string, ShaderIdentity & { size: Size; logicalSize: Size }>()
  const failed = new Map<string, ShaderIdentity>()
  let activeGraph = editor.graph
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

  function cancelReplacement(hash: string) {
    const replacement = replacing.get(hash)
    if (replacement) {
      replacement.disposed = true
      replacing.delete(hash)
    }
  }

  function stop(hash: string) {
    failedSizes.delete(hash)
    cancelReplacement(hash)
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

  async function createPlayerRenderer(
    player: Player,
    shader: PageShader,
    graph: SceneGraph,
    discardStale: () => boolean
  ): Promise<Player['renderer']> {
    const { canvas, logicalSize } = player
    const { preset, shape } = shader
    const fragment = fragmentShaderOf(preset)
    let mask: Parameters<typeof createFragmentRenderer>[4]
    if (shape) {
      const skia = getRenderer()
      const ck = skia?.ck ?? (await getCanvasKit())
      if (discardStale()) return null
      const node = graph.getNode(shape.node.id)
      if (!node) return null
      const resolution = { width: canvas.width, height: canvas.height }
      const alpha = rasterizeShaderShape(ck, graph, node, resolution, skia ?? undefined)
      mask = { ...resolution, alpha }
    }

    const renderer = fragment
      ? createFragmentRenderer(fragment, logicalSize, undefined, undefined, mask)
      : (await import('shaders/core')).createRendererFromJSON(structuredClone(preset))
    try {
      if (!discardStale()) {
        await renderer.initialize(canvas)
        return renderer
      }
    } catch (error) {
      renderer.dispose()
      throw error
    }
    renderer.dispose()
    return null
  }

  /**
   * Starts playing `hash`'s shader at `size`. A player that `replaces` one already playing, at
   * another size or shape, starts beside it. The old one keeps drawing until the new one is
   * ready, and the new one takes over at the same point in the animation.
   */
  async function start(hash: string, shader: PageShader, size: Size, replaces?: Player) {
    const { preset, shape, size: logicalSize } = shader
    const { graph } = editor
    const canvas = document.createElement('canvas')
    // The renderer sizes its buffer at the device pixel ratio itself.
    const fragment = fragmentShaderOf(preset)
    const ratio = fragment ? 1 : window.devicePixelRatio || 1
    canvas.width = Math.max(1, Math.round(size.width / ratio))
    canvas.height = Math.max(1, Math.round(size.height / ratio))
    const player: Player = {
      preset: JSON.stringify(preset),
      shapeKey: shape?.key,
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
    function discardStale() {
      if (player.disposed) return true
      const node = shape && graph.getNode(shape.node.id)
      if (editor.graph === graph && (!shape || (node && shaderShapeKey(node, graph) === shape.key)))
        return false
      if (replaces) cancelReplacement(hash)
      else stop(hash)
      return true
    }

    let renderer: Player['renderer']
    try {
      renderer = await createPlayerRenderer(player, shader, graph, discardStale)
    } catch (error) {
      if (discardStale()) return
      const identity = { preset: player.preset, shapeKey: player.shapeKey }
      console.warn('Could not play a shader', error)
      if (replacing.get(hash) === player) {
        replacing.delete(hash)
        failedSizes.set(hash, { ...identity, size, logicalSize })
      } else if (players.get(hash) === player) {
        stop(hash)
        failed.set(hash, identity)
      }
      return
    }
    if (!renderer) return
    if (discardStale()) {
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

  function matchesShader(identity: ShaderIdentity | undefined, target: ShaderIdentity) {
    return identity?.preset === target.preset && identity.shapeKey === target.shapeKey
  }

  /** Whether a replacement for `hash` failed at about `size` with this shader and shape. */
  function failedNear(hash: string, target: ShaderIdentity, size: Size, logicalSize: Size) {
    const failure = failedSizes.get(hash)
    if (!failure) return false
    if (
      matchesShader(failure, target) &&
      failure.logicalSize.width === logicalSize.width &&
      failure.logicalSize.height === logicalSize.height &&
      !differs(failure.size.width, size)
    )
      return true
    failedSizes.delete(hash)
    return false
  }

  function syncPlayer(hash: string, shader: PageShader) {
    if (!fragmentShaderOf(shader.preset) && !canDrawShaders()) return
    const target = { preset: JSON.stringify(shader.preset), shapeKey: shader.shape?.key }
    if (!matchesShader(failed.get(hash), target)) failed.delete(hash)
    const replacement = replacing.get(hash)
    if (replacement && !matchesShader(replacement, target)) cancelReplacement(hash)
    const visible = onScreen(shader.bounds)
    const size = screenSize(shader.bounds)
    const existing = players.get(hash)
    if (
      existing?.renderer &&
      visible &&
      !replacing.has(hash) &&
      (existing.shapeKey !== target.shapeKey || resized(existing, size, shader.size)) &&
      !failedNear(hash, target, size, shader.size)
    ) {
      void start(hash, shader, size, existing)
    }
    if (!players.has(hash) && visible && !failed.has(hash)) void start(hash, shader, size)
    const player = players.get(hash)
    if (!player) return
    player.nodeIds = shader.nodeIds
    player.worldToLocal = shader.worldToLocal
    player.visible = visible
  }

  function sync() {
    if (activeGraph !== editor.graph) {
      for (const hash of players.keys()) stop(hash)
      failed.clear()
      activeGraph = editor.graph
    }
    const view = getView()
    const playing = view.play !== null
    const wanted = shadersOnPage(editor, view.currentPageId, playing)
    for (const [hash, player] of players) {
      const shader = wanted.get(hash)
      if (
        !shader ||
        JSON.stringify(shader.preset) !== player.preset ||
        (!player.renderer && shader.shape?.key !== player.shapeKey)
      )
        stop(hash)
    }
    for (const [hash, shader] of wanted) syncPlayer(hash, shader)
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

  watch(
    () => [
      editor.graph,
      getView().play !== null,
      getView().currentPageId,
      editor.state.sceneVersion
    ],
    sync,
    { immediate: true }
  )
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
