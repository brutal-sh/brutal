import type { SceneNode } from '@open-pencil/scene-graph'
import type { Size } from '@open-pencil/scene-graph/primitives'
import {
  changesShaderShape,
  fragmentShaderOf,
  isShaderFrameCurrent,
  paintBackdropFragment,
  createShaderPaint,
  readShaderPaints,
  shaderFramePixels,
  shaderOfPaint,
  shaderPresetKey,
  shaderShapeKey,
  shaderUsesShapeDistance,
  withShaderPaints,
  type ShaderPaint
} from '@open-pencil/scene-graph/shaders'

import type { EditorContext, EditorOptions } from '#core/editor/types'

import { isSharedShaderFrame } from './ownership'
import type { ShaderRasterizer } from './types'

/** How long a layer must keep its size before its frames are drawn again. */
const SETTLE_MS = 150

/** How far drawing a page's shader frames has got. */
export interface ShaderFramesProgress {
  phase: 'drawing-shaders'
  completed: number
  total: number
}

/** Fields whose change can leave a shader's frame out of date. */
const FRAME_FIELDS = ['fills', 'strokes', 'pluginData', 'width', 'height'] as const

const frameKey = (shader: ShaderPaint, size: Size, shape?: string) =>
  JSON.stringify([shader.preset, Math.round(size.width), Math.round(size.height), shape])

function usesShape(shader: ShaderPaint): boolean {
  const fragment = fragmentShaderOf(shader.preset)
  return fragment !== null && shaderUsesShapeDistance(fragment)
}

/** The shaders `node`'s paints show. */
function shownShaders(node: SceneNode): ShaderPaint[] {
  return [...node.fills, ...node.strokes].flatMap((paint) => {
    const shader = shaderOfPaint(node, paint)
    return shader && !paintBackdropFragment(node, paint) ? [shader] : []
  })
}

/**
 * Keeps every shader paint's still frame drawn for its preset and its layer's size. A frame is
 * redrawn when its preset changes or its layer settles at a new size, and stored under the
 * image the paint already shows, so undoing any edit keeps paint and shader together. Frames
 * are drawn one at a time, since each one takes the GPU.
 */
export function createShaderFrames(
  ctx: EditorContext,
  options?: Pick<EditorOptions, 'shaderRasterizer'>
) {
  let rasterizer: ShaderRasterizer | null = options?.shaderRasterizer ?? null
  /** What this session drew under each image, which outranks a saved frame's size. */
  const drawn = new Map<string, string>()
  const pending = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let drawing: Promise<void> | null = null

  function shapeKey(shader: ShaderPaint, node: SceneNode): string | undefined {
    return usesShape(shader) ? shaderShapeKey(node, ctx.graph) : undefined
  }

  function isCurrent(shader: ShaderPaint, node: SceneNode): boolean {
    const shape = shapeKey(shader, node)
    const key = drawn.get(shader.image)
    if (key !== undefined) return key === frameKey(shader, node, shape)
    return isShaderFrameCurrent(shader, node, shape) && ctx.graph.images.has(shader.image)
  }

  function schedule(id: string, preview = false) {
    if (!rasterizer) return
    pending.add(id)
    if (timer) clearTimeout(timer)
    timer = setTimeout(
      () => {
        timer = null
        void drain()
      },
      preview ? 0 : SETTLE_MS
    )
  }

  /** The shaders on `pageId` whose frames are missing or out of date. */
  function staleOnPage(pageId: string): { id: string; shader: ShaderPaint }[] {
    const graph = ctx.graph
    return [...graph.getAllNodes()].flatMap((node) => {
      if (readShaderPaints(node).length === 0 || !graph.isDescendant(node.id, pageId)) return []
      return shownShaders(node)
        .filter((shader) => !isCurrent(shader, node))
        .map((shader) => ({ id: node.id, shader }))
    })
  }

  function independentFrame(node: SceneNode, shader: ShaderPaint): ShaderPaint {
    const graph = ctx.graph
    if (!isSharedShaderFrame(graph, shader.image)) return shader
    const image = createShaderPaint(shader.preset).shader.image
    const bytes = graph.images.get(shader.image)
    if (bytes) graph.images.set(image, bytes)
    let replaced = false
    const replace = <T extends SceneNode['fills'][number]>(paint: T): T => {
      if (replaced || paint.type !== 'IMAGE' || paint.imageHash !== shader.image) return paint
      replaced = true
      return { ...paint, imageHash: image }
    }
    const fills = node.fills.map(replace)
    const strokes = node.strokes.map(replace)
    const next = { ...shader, image }
    graph.updateNode(node.id, {
      fills,
      strokes,
      pluginData: withShaderPaints(node, [...fills, ...strokes], [next])
    })
    return next
  }

  async function drawFrame(id: string, requested: ShaderPaint, active: ShaderRasterizer) {
    const graph = ctx.graph
    const node = graph.getNode(id)
    const shaderToDraw = node && shownShaders(node).find((item) => item.image === requested.image)
    if (!node || !shaderToDraw || isCurrent(shaderToDraw, node)) return
    const size = { width: node.width, height: node.height }
    const shape = shapeKey(shaderToDraw, node)
    const key = frameKey(shaderToDraw, size, shape)
    const source = { graph, node, shape, renderer: ctx.getRenderer() ?? undefined }
    const bytes = await active.render(shaderToDraw.preset, shaderFramePixels(size), size, source)
    const now = graph === ctx.graph ? graph.getNode(id) : undefined
    const current = now && shownShaders(now).find((item) => item.image === requested.image)
    if (!bytes || !now || !current || active !== rasterizer) return
    if (key !== frameKey(current, now, shapeKey(current, now))) return
    const shader = graph.applyImportedStateDuring(() => independentFrame(now, current))
    graph.images.set(shader.image, bytes)
    drawn.set(shader.image, key)
    for (const renderer of ctx.getRenderers()) renderer.forgetImage(shader.image)
    // Not an edit of its own: the frame follows the preset and size an edit set.
    graph.applyImportedStateDuring(() => {
      graph.updateNode(id, {
        pluginData: withShaderPaints(
          now,
          [...now.fills, ...now.strokes],
          [{ ...shader, frame: { ...size, preset: shaderPresetKey(shader.preset), shape } }]
        )
      })
    })
    ctx.requestRender()
  }

  async function drawPending() {
    while (pending.size > 0) {
      const active = rasterizer
      if (!active) return
      const [id] = pending
      pending.delete(id)
      const node = ctx.graph.getNode(id)
      if (!node) continue
      for (const shader of shownShaders(node)) {
        // A frame that fails to draw keeps the one it has, and the next edit tries again.
        await drawFrame(id, shader, active).catch((error: unknown) => {
          console.warn('Could not draw a shader frame', error)
        })
      }
    }
  }

  /** Runs `work` once no other drawing is under way, so frames draw one at a time. */
  async function exclusive(work: () => Promise<void>): Promise<void> {
    if (drawing) {
      await drawing
      return exclusive(work)
    }
    drawing = work().finally(() => {
      drawing = null
    })
    await drawing
  }

  /** Draws what is pending, after any drawing already under way. */
  async function drain(): Promise<void> {
    if (pending.size > 0) await exclusive(drawPending)
  }

  /**
   * Draws the frames `pageId` needs before it is shown, as its fonts are loaded first, so the
   * page never appears with a shader missing. Without a rasterizer the saved frames stay.
   */
  async function drawPageShaderFrames(
    pageId: string,
    options: { signal?: AbortSignal; onProgress?: (progress: ShaderFramesProgress) => void } = {}
  ): Promise<void> {
    const active = rasterizer
    const stale = active ? staleOnPage(pageId) : []
    if (!active || stale.length === 0) return
    const progress = (completed: number) =>
      options.onProgress?.({ phase: 'drawing-shaders', completed, total: stale.length })
    progress(0)
    await exclusive(async () => {
      // A switch cancelled while other frames were drawing stops before drawing its own.
      for (const [index, { id, shader }] of stale.entries()) {
        options.signal?.throwIfAborted()
        await drawFrame(id, shader, active).catch((error: unknown) => {
          console.warn('Could not draw a shader frame', error)
        })
        options.signal?.throwIfAborted()
        progress(index + 1)
      }
    })
  }

  function scheduleBooleanShapes(id: string | null, preview = false) {
    const graph = ctx.graph
    let node = id ? graph.getNode(id) : undefined
    const visited = new Set<string>()
    while (node && !visited.has(node.id)) {
      visited.add(node.id)
      if (node.type === 'BOOLEAN_OPERATION' && readShaderPaints(node).some(usesShape)) {
        schedule(node.id, preview)
      }
      node = node.parentId ? graph.getNode(node.parentId) : undefined
    }
  }

  function onUpdate(id: string, changes: Partial<SceneNode>, preview = false) {
    const changesFrame = FRAME_FIELDS.some((field) => field in changes)
    const changesOutline = changesShaderShape(changes)
    if (!changesFrame && !changesOutline) return
    const node = ctx.graph.getNode(id)
    if (!node) return
    const shaders = readShaderPaints(node)
    if (changesFrame ? shaders.length > 0 : shaders.some(usesShape)) schedule(id, preview)
    if (changesOutline) scheduleBooleanShapes(node.parentId, preview)
  }

  ctx.onEditorEvent('node:created', (node) => {
    if (readShaderPaints(node).length > 0) schedule(node.id)
    scheduleBooleanShapes(node.parentId)
  })
  ctx.onEditorEvent('node:updated', onUpdate)
  ctx.onEditorEvent('node:previewUpdated', (id, changes) => onUpdate(id, changes, true))
  ctx.onEditorEvent('node:deleted', (_id, parent) => scheduleBooleanShapes(parent))
  ctx.onEditorEvent('node:reparented', (_id, from, to) => {
    scheduleBooleanShapes(from)
    scheduleBooleanShapes(to)
  })
  ctx.onEditorEvent('node:reordered', (_id, parent, _index, previous) => {
    scheduleBooleanShapes(parent)
    if (previous !== parent) scheduleBooleanShapes(previous)
  })
  // A new document's frames are drawn page by page as each is prepared.
  ctx.onEditorEvent('graph:replaced', () => {
    drawn.clear()
    pending.clear()
  })

  /** Draws shader frames with `next`, or stops drawing them when null. */
  function setShaderRasterizer(next: ShaderRasterizer | null) {
    if (rasterizer === next) return
    rasterizer?.destroy?.()
    rasterizer = next
  }

  const hasShaderRasterizer = () => rasterizer !== null

  /** Resolves once every frame waiting to be drawn has been drawn. */
  async function settleShaderFrames(): Promise<void> {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    await drain()
  }

  return { setShaderRasterizer, hasShaderRasterizer, settleShaderFrames, drawPageShaderFrames }
}
