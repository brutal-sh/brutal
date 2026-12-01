import { whenever } from '@vueuse/core'
import type { CanvasKit } from 'canvaskit-wasm'
import { onScopeDispose } from 'vue'
import type { Ref } from 'vue'

import { getCanvasKit } from '@open-pencil/core/canvaskit'

type CanvasKitLoaderOptions = {
  canvasRef: Ref<HTMLCanvasElement | null>
  lifecycle: { destroyed: boolean }
  setCanvasKit: (ck: CanvasKit | null) => void
  /** Whether a surface the canvas can draw on was made. */
  createSurface: (canvas: HTMLCanvasElement) => boolean
  loadFonts: () => Promise<unknown> | undefined
  renderNow: () => void
  onReady?: () => void
  onFailed?: (error: unknown) => void
}

export function useCanvasKitLoader({
  canvasRef,
  lifecycle,
  setCanvasKit,
  createSurface,
  loadFonts,
  renderNow,
  onReady,
  onFailed
}: CanvasKitLoaderOptions) {
  const isDestroyed = () => lifecycle.destroyed
  let kit: CanvasKit | null = null
  let started = false

  function reportFailure(error: unknown) {
    if (isDestroyed()) return
    if (!onFailed) throw error
    onFailed(error)
  }

  async function init(canvas: HTMLCanvasElement) {
    if (!createSurface(canvas)) {
      throw new Error('Could not create a WebGL or 2D drawing surface')
    }
    await loadFonts()
    if (isDestroyed()) return
    renderNow()
    onReady?.()
  }

  /** Until startup owns a sized canvas, the resize observer must leave surface creation here. */
  function handleInitialSize(canvas: HTMLCanvasElement): boolean {
    if (started) return false
    if (kit && !isDestroyed() && canvas.clientWidth > 0 && canvas.clientHeight > 0) {
      started = true
      setCanvasKit(kit)
      void init(canvas).catch(reportFailure)
    }
    return true
  }

  async function load() {
    const loaded = await getCanvasKit()
    const canvas = canvasRef.value
    if (!canvas || isDestroyed()) return
    kit = loaded
    handleInitialSize(canvas)
  }

  // Start once there is a canvas: a CanvasSurface child hands its element over after the
  // root has mounted, so waiting for mount alone would find none.
  whenever(canvasRef, () => void load().catch(reportFailure), {
    once: true,
    flush: 'post',
    immediate: true
  })

  onScopeDispose(() => {
    lifecycle.destroyed = true
  })
  return { handleInitialSize }
}
