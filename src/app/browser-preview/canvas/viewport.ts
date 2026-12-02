import { VIEWPORT_ZOOM_MIN } from '@open-pencil/core/constants'
import type { ViewportTransform } from '@open-pencil/core/geometry'
import type { Rect } from '@open-pencil/scene-graph/primitives'

export const CANVAS_BROWSER_HEADER_HEIGHT = 32
// Leave room for the compact menu, pause, and one contextual action.
export const CANVAS_BROWSER_MIN_WIDTH = 112
export const MAX_BROWSER_VIEW_WIDTH = 1920
export const MAX_BROWSER_VIEW_HEIGHT = 1200

const REVEAL_MARGIN = 12

function contains(area: Rect, bounds: Rect) {
  return (
    bounds.x >= area.x &&
    bounds.y >= area.y &&
    bounds.x + bounds.width <= area.x + area.width &&
    bounds.y + bounds.height <= area.y + area.height
  )
}

function withoutObstacle(area: Rect, obstacle: Rect): Rect[] {
  const right = area.x + area.width
  const bottom = area.y + area.height
  const overlapLeft = Math.max(area.x, obstacle.x)
  const overlapTop = Math.max(area.y, obstacle.y)
  const overlapRight = Math.min(right, obstacle.x + obstacle.width)
  const overlapBottom = Math.min(bottom, obstacle.y + obstacle.height)
  if (overlapLeft >= overlapRight || overlapTop >= overlapBottom) return [area]
  return [
    { ...area, width: overlapLeft - area.x },
    { ...area, x: overlapRight, width: right - overlapRight },
    { ...area, height: overlapTop - area.y },
    { ...area, y: overlapBottom, height: bottom - overlapBottom }
  ].filter(
    (piece) =>
      piece.width >= CANVAS_BROWSER_MIN_WIDTH && piece.height > CANVAS_BROWSER_HEADER_HEIGHT
  )
}

function browserAreas(viewport: Rect, obstacles: Rect[]) {
  return obstacles.reduce(
    (areas, obstacle) => {
      const pieces = areas.flatMap((area) => withoutObstacle(area, obstacle))
      return pieces.filter(
        (piece, index) =>
          !pieces.some(
            (other, otherIndex) =>
              otherIndex !== index &&
              contains(other, piece) &&
              (other.width > piece.width || other.height > piece.height || otherIndex < index)
          )
      )
    },
    [viewport]
  )
}

/** Pan the least needed at the current scale, or zoom out only as much as the opening requires. */
export function revealCanvasBrowser(
  browser: Rect,
  view: ViewportTransform,
  viewport: Rect,
  obstacles: Rect[]
): ViewportTransform | null {
  const current = {
    x: browser.x * view.zoom + view.panX,
    y: browser.y * view.zoom + view.panY,
    width: browser.width * view.zoom,
    height: browser.height * view.zoom
  }
  const areas = browserAreas(viewport, obstacles)
  if (
    current.width <= MAX_BROWSER_VIEW_WIDTH &&
    current.height - CANVAS_BROWSER_HEADER_HEIGHT <= MAX_BROWSER_VIEW_HEIGHT &&
    areas.some((area) => contains(area, current))
  )
    return null

  let best: { view: ViewportTransform; distance: number } | null = null
  for (const area of areas) {
    const zoom = Math.min(
      view.zoom,
      (area.width - REVEAL_MARGIN * 2) / browser.width,
      (area.height - REVEAL_MARGIN * 2) / browser.height,
      MAX_BROWSER_VIEW_WIDTH / browser.width,
      (MAX_BROWSER_VIEW_HEIGHT + CANVAS_BROWSER_HEADER_HEIGHT) / browser.height
    )
    const width = browser.width * zoom
    const height = browser.height * zoom
    if (
      zoom < VIEWPORT_ZOOM_MIN ||
      width < CANVAS_BROWSER_MIN_WIDTH ||
      height <= CANVAS_BROWSER_HEADER_HEIGHT
    )
      continue

    const centerX = current.x + current.width / 2
    const centerY = current.y + current.height / 2
    const x = Math.max(
      area.x + REVEAL_MARGIN,
      Math.min(centerX - width / 2, area.x + area.width - REVEAL_MARGIN - width)
    )
    const y = Math.max(
      area.y + REVEAL_MARGIN,
      Math.min(centerY - height / 2, area.y + area.height - REVEAL_MARGIN - height)
    )
    const distance = Math.hypot(x + width / 2 - centerX, y + height / 2 - centerY)
    if (!best || zoom > best.view.zoom || (zoom === best.view.zoom && distance < best.distance)) {
      best = { view: { zoom, panX: x - browser.x * zoom, panY: y - browser.y * zoom }, distance }
    }
  }
  return best?.view ?? null
}
