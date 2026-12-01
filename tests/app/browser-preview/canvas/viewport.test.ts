import { describe, expect, test } from 'bun:test'

import { revealCanvasBrowser } from '@/app/browser-preview/canvas/viewport'

const viewport = { x: 0, y: 0, width: 1200, height: 800 }
const browser = { x: 200, y: 100, width: 300, height: 240 }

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
