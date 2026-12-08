import type { CanvasKit } from 'canvaskit-wasm'
import { onScopeDispose } from 'vue'
import type { Ref } from 'vue'

import type { Editor, EditorState } from '@open-pencil/core'
import { SkiaRenderer } from '@open-pencil/core/canvas'

import {
  supportsWideGamutPresentation,
  type PresentationColorSpace
} from '#vue/canvas/surface/color-space'
import {
  makeGLSurface,
  releaseWebGLContext,
  sizeCanvas,
  type CanvasGLContext,
  type CanvasGLHandle
} from '#vue/canvas/surface/gl-surface'
import { createImagePreviewDecoder } from '#vue/canvas/surface/image-preview'
import { useCanvasKitLoader } from '#vue/canvas/surface/kit-loader'
import { createCanvasRenderLoop } from '#vue/canvas/surface/render-loop'
import { useCanvasResizeObserver } from '#vue/canvas/surface/resize-observer'
import { createBackdropMotion } from '#vue/canvas/surface/shader/backdrop-motion'
import { createFragmentEffectRenderer } from '#vue/canvas/surface/shader/effect'
import { createShaderRasterizer } from '#vue/canvas/surface/shader/rasterizer'
import type { CanvasRenderLayer, UseCanvasOptions } from '#vue/canvas/surface/types'
import { editorMessages } from '#vue/i18n/messages/editor'

type SurfaceManagerState = {
  renderer: SkiaRenderer | null
  glContext: CanvasGLContext | null
  glHandle: CanvasGLHandle | null
  /** The canvas the WebGL context belongs to, kept until the context is released. */
  glCanvas: HTMLCanvasElement | null
  softwareCanvas: HTMLCanvasElement | null
  presentation: PresentationColorSpace | null
}

export function createCanvasSurfaceManager({
  editor,
  canvasRef,
  options,
  getCanvasKit,
  isDestroyed,
  shouldShowRulers
}: {
  editor: Editor
  canvasRef: { value: HTMLCanvasElement | null }
  options: UseCanvasOptions | undefined
  getCanvasKit: () => CanvasKit | null
  isDestroyed: () => boolean
  shouldShowRulers: () => boolean
}) {
  const state: SurfaceManagerState = {
    renderer: null,
    glContext: null,
    glHandle: null,
    glCanvas: null,
    softwareCanvas: null,
    presentation: null
  }
  let sceneBackingRenderTimer: ReturnType<typeof setTimeout> | null = null
  let disposed = false
  const fragmentEffects = createFragmentEffectRenderer()
  const backdropMotion =
    options?.layer === 'overlays'
      ? null
      : createBackdropMotion(
          () => renderLoop.markDirty(),
          () => options?.shouldSuspendRender?.() === true
        )

  // The scene of an editing canvas shows an empty sticky note's placeholder, and every layer an
  // empty connector label's while it is typed into, as the overlays draw the text being edited,
  // in the interface language, and draws them again when the language changes.
  const showsStickyPlaceholder = options?.layer !== 'overlays'
  let stickyPlaceholder: string = editorMessages.get().stickyPlaceholder
  let connectorLabelPlaceholder: string = editorMessages.get().connectorLabelPlaceholder
  const stopPlaceholders = editorMessages.subscribe((messages) => {
    if (
      messages.stickyPlaceholder === stickyPlaceholder &&
      messages.connectorLabelPlaceholder === connectorLabelPlaceholder
    ) {
      return
    }
    ;({ stickyPlaceholder, connectorLabelPlaceholder } = messages)
    if (!state.renderer) return
    showPlaceholders(state.renderer)
    editor.requestRender()
  })

  function showPlaceholders(renderer: SkiaRenderer) {
    renderer.connectorLabelPlaceholder = connectorLabelPlaceholder
    if (showsStickyPlaceholder) renderer.stickyPlaceholder = stickyPlaceholder
  }

  function configureRenderer(renderer: SkiaRenderer) {
    renderer.onImagePreviewReady = () => renderLoop.markDirty()
    renderer.imagePreviews.setDecoder(createImagePreviewDecoder())
    renderer.presentationColorSpace = state.presentation ?? 'srgb'
    renderer.tracksSceneSettlement = options?.layer !== 'overlays'
    renderer.tiledSceneEnabled = !state.softwareCanvas && options?.sceneRenderer === 'tiled'
    showPlaceholders(renderer)
    editor.setCanvasKit(renderer.ck, renderer)
    // The scene surface draws shader frames; an overlay surface has none to draw.
    if (options?.layer !== 'overlays' && !editor.hasShaderRasterizer())
      editor.setShaderRasterizer(createShaderRasterizer())
  }

  function clearSceneBackingRenderTimer() {
    if (sceneBackingRenderTimer === null) return
    clearTimeout(sceneBackingRenderTimer)
    sceneBackingRenderTimer = null
  }

  /** Releases the Skia context and the WebGL context CanvasKit registered for this canvas. */
  function releaseGLContext() {
    state.glContext?.delete()
    state.glContext = null
    const ck = getCanvasKit()
    if (ck && state.glHandle !== null) releaseWebGLContext(ck, state.glHandle, state.glCanvas)
    state.glHandle = null
    state.glCanvas = null
  }

  function makeSoftwareSurface(ck: CanvasKit, canvas: HTMLCanvasElement) {
    // CanvasKit's software surface needs a 2D context on this same canvas.
    return canvas.getContext('2d') ? ck.MakeSWCanvasSurface(canvas) : null
  }

  function makeCanvasSurface(ck: CanvasKit, canvas: HTMLCanvasElement) {
    const result =
      state.softwareCanvas === canvas
        ? null
        : makeGLSurface(ck, canvas, options, null, editor.graph.documentColorSpace)
    state.glContext = result?.glContext ?? null
    state.glHandle = result?.glHandle ?? null
    state.glCanvas = state.glHandle === null ? null : canvas

    if (result?.surface) {
      state.softwareCanvas = null
      state.presentation = result.presentation
      return result.surface
    }

    const surface = makeSoftwareSurface(ck, canvas)
    state.softwareCanvas = surface ? canvas : null
    releaseGLContext()
    state.presentation = surface ? 'srgb' : null
    return surface
  }

  function createSurface(
    canvas: HTMLCanvasElement,
    { reloadFonts = false }: { reloadFonts?: boolean } = {}
  ): boolean {
    if (disposed || isDestroyed()) return false
    const ck = getCanvasKit()
    if (!ck) return false

    if (state.renderer) editor.removeCanvasRenderer(state.renderer)
    state.renderer?.destroy()
    state.renderer = null
    backdropMotion?.pause()
    releaseGLContext()

    sizeCanvas(canvas, editor, options?.onViewportResize)

    const surface = makeCanvasSurface(ck, canvas)
    options?.onPresentation?.(state.presentation)
    if (!surface) {
      delete canvas.dataset.ready
      canvas.dataset.surfaceError = 'unavailable'
      return false
    }

    const glCtx = state.softwareCanvas ? null : canvas.getContext('webgl2')
    state.renderer = new SkiaRenderer(ck, surface, glCtx)
    if (!state.softwareCanvas) {
      state.renderer.fragmentEffectRenderer = fragmentEffects.draw
      state.renderer.backdropMotion = backdropMotion?.sample ?? null
    }
    configureRenderer(state.renderer)
    delete canvas.dataset.surfaceError
    canvas.dataset.ready = '1'

    // When the surface is recreated after a resize fallback, destroyRenderer
    // has cleared the module-level fontProvider — the new renderer must reload.
    // On initial mount, kit-loader.init() handles loadFonts, so skip here.
    if (reloadFonts && !isDestroyed()) {
      void state.renderer.loadFonts(renderNow).then(() => {
        if (!isDestroyed()) renderNow()
        return undefined
      })
    }
    return true
  }

  function acknowledgePresentation() {
    const renderedState = options?.getRenderState?.() ?? editor.state
    options?.onPresented?.({
      renderVersion: renderedState.renderVersion,
      sceneVersion: renderedState.sceneVersion
    })
  }

  /** UI floating over the canvas this frame, which edge-pinned overlays avoid. */
  function overlayObstacles() {
    return options?.getOverlayObstacles?.() ?? []
  }

  function drawScene(
    renderer: SkiaRenderer,
    canvas: HTMLCanvasElement,
    view: EditorState,
    layer: CanvasRenderLayer,
    width: number,
    height: number
  ) {
    renderer.overlayObstacles = overlayObstacles()
    const motion = renderer.backdropMotion && backdropMotion
    motion?.begin(editor.graph, canvas, view, { width, height })
    try {
      renderer.renderFromEditorState(
        view,
        editor.graph,
        editor.textEditor,
        width,
        height,
        shouldShowRulers(),
        layer,
        editor.isInteractiveEditing()
      )
    } finally {
      motion?.end()
    }
  }

  function deferFrame() {
    backdropMotion?.pause()
    renderLoop.markDirty()
  }

  function renderNow() {
    // The loader draws after fonts are ready. A resize or queued frame can arrive
    // earlier, when drawing the scene would build caches that font loading invalidates.
    const canvas = canvasRef.value
    const renderer = state.renderer
    if (!renderer?.fontsLoaded || isDestroyed() || !canvas) return
    // Initialization and resize can draw outside the animation-frame loop.
    if (options?.shouldSuspendRender?.()) {
      deferFrame()
      return
    }
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (options?.prepareFrame?.(width, height) === false) {
      deferFrame()
      return
    }
    const view = options?.getRenderState?.() ?? editor.state
    const layer = options?.layer ?? 'full'
    drawScene(renderer, canvas, view, layer, width, height)
    renderLoop.markRendered()
    options?.onFrame?.({ panX: view.panX, panY: view.panY, zoom: view.zoom })
    acknowledgePresentation()
    clearSceneBackingRenderTimer()
    if (layer === 'scene') scheduleSceneContinuation(renderer)
  }

  function scheduleSceneContinuation(renderer: SkiaRenderer) {
    if (renderer.tiledScenePending) renderLoop.markDirty()
    if (renderer.sceneBackingNeedsCrispRender) {
      const delay = Math.max(0, renderer.sceneBackingPreviewUntil - performance.now())
      sceneBackingRenderTimer = setTimeout(() => renderLoop.markDirty(), delay)
    }
  }

  const renderLoop = createCanvasRenderLoop(editor, renderNow, {
    layer: options?.layer,
    getRenderState: options?.getRenderState,
    shouldSuspendRender: options?.shouldSuspendRender
  })

  function resizeCanvas(canvas: HTMLCanvasElement) {
    const ck = getCanvasKit()
    if (!ck || !state.renderer) {
      createSurface(canvas)
      return
    }

    sizeCanvas(canvas, editor, options?.onViewportResize)

    if (state.softwareCanvas === canvas) {
      const surface = makeSoftwareSurface(ck, canvas)
      if (surface) {
        state.renderer.replaceSurface(surface)
        renderNow()
      }
      return
    }

    const result = makeGLSurface(
      ck,
      canvas,
      options,
      state.glContext,
      editor.graph.documentColorSpace
    )
    state.glContext = result.glContext
    state.presentation = result.presentation
    options?.onPresentation?.(result.presentation)
    const surface = result.surface
    if (!surface) {
      console.warn('Falling back to full surface recreation after resize')
      createSurface(canvas, { reloadFonts: true })
      return
    }
    state.renderer.presentationColorSpace = result.presentation ?? 'srgb'
    state.renderer.replaceSurface(surface)
    renderNow()
  }

  const wantsWideGamut = () =>
    editor.graph.documentColorSpace === 'display-p3' && supportsWideGamutPresentation()

  /** A P3 document needs the P3 surface, and vice versa; documents arrive after mount. */
  function refreshPresentation() {
    if (isDestroyed()) return
    const canvas = canvasRef.value
    if (!canvas || state.softwareCanvas === canvas) return
    if (wantsWideGamut() === (state.presentation === 'display-p3')) return
    createSurface(canvas, { reloadFonts: true })
  }

  const stopPresentationRefresh = editor.onEditorEvent('graph:replaced', refreshPresentation)
  const stopColorSpaceRefresh = editor.onEditorEvent(
    'document:color-space-changed',
    refreshPresentation
  )

  function destroy() {
    if (disposed) return
    disposed = true
    const canvas = state.glCanvas ?? state.softwareCanvas ?? canvasRef.value
    stopPlaceholders()
    stopPresentationRefresh()
    stopColorSpaceRefresh()
    clearSceneBackingRenderTimer()
    backdropMotion?.destroy()
    renderLoop.pause()
    if (state.renderer) editor.removeCanvasRenderer(state.renderer)
    state.renderer?.destroy()
    state.renderer = null
    fragmentEffects.destroy()
    releaseGLContext()
    if (canvas) options?.onCanvasRelease?.(canvas)
  }

  return {
    createSurface,
    resizeCanvas,
    renderNow,
    destroy,
    markDirty: () => renderLoop.markDirty(),
    getRenderer: () => state.renderer,
    getPresentation: () => state.presentation
  }
}

export function useCanvasSurfaceLifecycle({
  canvasRef,
  surface,
  setCanvasKit,
  lifecycle,
  onReady,
  onFailed
}: {
  canvasRef: Ref<HTMLCanvasElement | null>
  surface: ReturnType<typeof createCanvasSurfaceManager>
  setCanvasKit: (ck: CanvasKit | null) => void
  lifecycle: { destroyed: boolean }
  onReady?: () => void
  onFailed?: (error: unknown) => void
}) {
  const { handleInitialSize } = useCanvasKitLoader({
    canvasRef,
    lifecycle,
    setCanvasKit,
    createSurface: surface.createSurface,
    loadFonts: () => surface.getRenderer()?.loadFonts(surface.renderNow),
    renderNow: surface.renderNow,
    onReady,
    onFailed
  })

  const { cancelResize } = useCanvasResizeObserver({
    canvasRef,
    handleInitialSize,
    resizeCanvas: surface.resizeCanvas
  })

  onScopeDispose(() => {
    lifecycle.destroyed = true
    cancelResize()
    surface.destroy()
  })
}
