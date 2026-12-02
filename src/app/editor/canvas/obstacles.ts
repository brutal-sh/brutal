import type { Rect } from '@open-pencil/scene-graph/primitives'

/** Marks UI that floats over the canvas, such as the toolbar, for overlays to keep clear of. */
const CANVAS_OBSTACLE_ATTRIBUTE = 'data-canvas-obstacle'

/** The part of the canvas inside the window, in canvas CSS pixels. */
export function canvasViewportRect(canvas: HTMLElement): Rect {
  const box = canvas.getBoundingClientRect()
  const x = Math.max(0, -box.left)
  const y = Math.max(0, -box.top)
  return {
    x,
    y,
    width: Math.min(window.innerWidth, box.right) - box.left - x,
    height: Math.min(window.innerHeight, box.bottom) - box.top - y
  }
}

/** Floating UI over a canvas, as rectangles in the canvas's CSS pixels. */
export function canvasOverlayObstacles(canvas: HTMLElement | null): Rect[] {
  if (!canvas) return []
  const box = canvas.getBoundingClientRect()
  return [...document.querySelectorAll(`[${CANVAS_OBSTACLE_ATTRIBUTE}]`)].flatMap((element) => {
    const rect = element.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return []
    return [
      { x: rect.left - box.left, y: rect.top - box.top, width: rect.width, height: rect.height }
    ]
  })
}
