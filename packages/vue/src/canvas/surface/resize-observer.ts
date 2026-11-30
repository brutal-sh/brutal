import { useResizeObserver } from '@vueuse/core'
import type { Ref } from 'vue'

type ResizeObserverOptions = {
  canvasRef: Ref<HTMLCanvasElement | null>
  handleInitialSize: (canvas: HTMLCanvasElement) => boolean
  resizeCanvas: (canvas: HTMLCanvasElement) => void
}

export function useCanvasResizeObserver({
  canvasRef,
  handleInitialSize,
  resizeCanvas
}: ResizeObserverOptions) {
  let resizeRaf = 0

  function cancelResize() {
    cancelAnimationFrame(resizeRaf)
  }

  useResizeObserver(canvasRef, () => {
    const canvas = canvasRef.value
    if (!canvas || handleInitialSize(canvas) || resizeRaf) return
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0
      resizeCanvas(canvas)
    })
  })

  return { cancelResize }
}
