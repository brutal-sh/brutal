import { describe, expect, test } from 'bun:test'

import {
  CANVAS_BROWSER_HEADER_HEIGHT,
  frameCanvasBrowser,
  revealCanvasBrowser,
  visibleCanvasBrowserBounds
} from '@/app/browser-preview/canvas/viewport'

const viewport = { x: 0, y: 0, width: 1200, height: 800 }
const browser = { x: 200, y: 100, width: 300, height: 240 }

test('keeps the full toolbar height at a fractional canvas position', () => {
  const header = { x: 160.25, y: 40.35, width: 200, height: CANVAS_BROWSER_HEADER_HEIGHT }

  expect(visibleCanvasBrowserBounds(header, viewport, [], CANVAS_BROWSER_HEADER_HEIGHT)).toEqual(
    header
  )
})

describe('framing a selected canvas browser', () => {
  test('enlarges a small browser into the space between the sidebar and inspector', () => {
    const sidebar = { x: 0, y: 0, width: 220, height: 800 }
    const inspector = { x: 934, y: 0, width: 266, height: 800 }
    const small = { x: 165, y: 12, width: 154, height: 102 }
    const next = frameCanvasBrowser(small, viewport, [sidebar, inspector])
    expect(next).not.toBeNull()
    if (!next) return

    expect(next.zoom).toBeGreaterThan(4)
    expect(small.x * next.zoom + next.panX).toBeGreaterThan(sidebar.width)
    expect((small.x + small.width) * next.zoom + next.panX).toBeLessThan(inspector.x)
    expect((small.y + small.height / 2) * next.zoom + next.panY).toBeCloseTo(400)
  })

  test('keeps the web content within the native surface size on a large display', () => {
    const large = { ...viewport, width: 4000, height: 3000 }
    const next = frameCanvasBrowser(browser, large, [])
    expect(next).not.toBeNull()
    if (!next) return

    expect(browser.height * next.zoom).toBeCloseTo(1232)
    expect(browser.width * next.zoom).toBeLessThan(1920)
  })

  test('falls back when the usable area cannot fit the browser controls', () => {
    const inspector = { x: 105, y: 0, width: 1095, height: 800 }
    expect(frameCanvasBrowser(browser, viewport, [inspector])).toBeNull()
  })
})

describe('revealing a canvas browser', () => {
  test('leaves a visible browser steady even above 100 percent', () => {
    expect(revealCanvasBrowser(browser, { panX: 0, panY: 0, zoom: 2 }, viewport, [])).toBeNull()
  })

  test('moves a clipped browser past the toolbar without changing its scale or vertical position', () => {
    const toolbar = { x: 0, y: 100, width: 48, height: 600 }
    const view = { panX: -450, panY: 0, zoom: 2 }

    expect(revealCanvasBrowser(browser, view, viewport, [toolbar])).toEqual({
      zoom: 2,
      panX: -340,
      panY: 0
    })
  })

  test('zooms out to fit between opposing chrome when panning alone cannot make room', () => {
    const sidebar = { x: 0, y: 0, width: 200, height: 320 }
    const inspector = { x: 600, y: 0, width: 200, height: 320 }
    const narrow = { x: 0, y: 0, width: 800, height: 320 }
    const view = { panX: 0, panY: 0, zoom: 2 }
    const next = revealCanvasBrowser(browser, view, narrow, [sidebar, inspector])
    expect(next).not.toBeNull()
    if (!next) return

    expect(next.zoom).toBeCloseTo(296 / 240)
    expect(browser.x * next.zoom + next.panX).toBeGreaterThan(200)
    expect((browser.x + browser.width) * next.zoom + next.panX).toBeLessThan(600)
    expect(browser.y * next.zoom + next.panY).toBeGreaterThan(0)
    expect((browser.y + browser.height) * next.zoom + next.panY).toBeLessThan(320)
  })
})
