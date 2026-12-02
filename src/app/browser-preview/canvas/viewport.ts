import { VIEWPORT_ZOOM_MAX, VIEWPORT_ZOOM_MIN } from '@open-pencil/core/constants'
import type { ViewportTransform } from '@open-pencil/core/geometry'
import type { Rect } from '@open-pencil/scene-graph/primitives'

export const CANVAS_BROWSER_HEADER_HEIGHT = 32
// Leave room for the compact menu and Open or Pause at overview zoom.
export const CANVAS_BROWSER_MIN_WIDTH = 96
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
  ]
}

function browserAreas(viewport: Rect, obstacles: Rect[], minWidth: number, minHeight: number) {
  return obstacles.reduce(
    (areas, obstacle) => {
      const pieces = areas
        .flatMap((area) => withoutObstacle(area, obstacle))
        .filter((piece) => piece.width >= minWidth && piece.height >= minHeight)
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

/** Find the largest rectangle that can show the native page without covering editor controls. */
export function visibleCanvasBrowserBounds(
  browser: Rect,
  viewport: Rect,
  obstacles: Rect[],
  minHeight = 1
): Rect | null {
  const x = Math.max(browser.x, viewport.x)
  const y = Math.max(browser.y, viewport.y)
  // Subtract the clipped amount to preserve exact sizes at fractional positions.
  const width = Math.min(browser.width - (x - browser.x), viewport.width - (x - viewport.x))
  const height = Math.min(browser.height - (y - browser.y), viewport.height - (y - viewport.y))
  if (width < 1 || height < minHeight) return null

  let visible: Rect | null = null
  for (const area of browserAreas({ x, y, width, height }, obstacles, 1, minHeight)) {
    if (!visible || area.width * area.height > visible.width * visible.height) visible = area
  }
  return visible
}

function fittedBrowserZoom(browser: Rect, area: Rect, ceiling: number): number | undefined {
  const zoom = Math.min(
    ceiling,
    (area.width - REVEAL_MARGIN * 2) / browser.width,
    (area.height - REVEAL_MARGIN * 2) / browser.height,
    MAX_BROWSER_VIEW_WIDTH / browser.width,
    (MAX_BROWSER_VIEW_HEIGHT + CANVAS_BROWSER_HEADER_HEIGHT) / browser.height
  )
  if (
    zoom >= VIEWPORT_ZOOM_MIN &&
    browser.width * zoom >= CANVAS_BROWSER_MIN_WIDTH &&
    browser.height * zoom > CANVAS_BROWSER_HEADER_HEIGHT
  )
    return zoom
  return undefined
}

/** Fill the largest usable canvas area with the selected browser. */
export function frameCanvasBrowser(
  browser: Rect,
  viewport: Rect,
  obstacles: Rect[]
): ViewportTransform | null {
  let best: ViewportTransform | null = null
  for (const area of browserAreas(
    viewport,
    obstacles,
    CANVAS_BROWSER_MIN_WIDTH,
    CANVAS_BROWSER_HEADER_HEIGHT
  )) {
    const zoom = fittedBrowserZoom(browser, area, VIEWPORT_ZOOM_MAX)
    if (zoom === undefined || (best && zoom <= best.zoom)) continue
    best = {
      zoom,
      panX: area.x + area.width / 2 - (browser.x + browser.width / 2) * zoom,
      panY: area.y + area.height / 2 - (browser.y + browser.height / 2) * zoom
    }
  }
  return best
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
  const areas = browserAreas(
    viewport,
    obstacles,
    CANVAS_BROWSER_MIN_WIDTH,
    CANVAS_BROWSER_HEADER_HEIGHT
  )
  if (
    current.width <= MAX_BROWSER_VIEW_WIDTH &&
    current.height - CANVAS_BROWSER_HEADER_HEIGHT <= MAX_BROWSER_VIEW_HEIGHT &&
    areas.some((area) => contains(area, current))
  )
    return null

  let best: { view: ViewportTransform; distance: number } | null = null
  for (const area of areas) {
    const zoom = fittedBrowserZoom(browser, area, view.zoom)
    if (zoom === undefined) continue
    const width = browser.width * zoom
    const height = browser.height * zoom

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
