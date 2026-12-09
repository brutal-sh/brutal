import { afterEach, beforeEach, expect, test } from 'bun:test'

import { effectScope, nextTick, shallowRef } from 'vue'

import { createEditor } from '@open-pencil/core'

import { createPanMomentum } from '#vue/shared/input/pan/momentum'
import { setupPanZoom } from '#vue/shared/input/pan/zoom'
import { PINCH_SCALE_EXPONENT } from '#vue/shared/input/wheel'

import { asDouble } from '#tests/helpers/doubles'

const originalFrame = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame')
let fixture: ReturnType<typeof setup>

function setup() {
  const editor = createEditor()
  const scope = effectScope()
  const surface = new EventTarget()
  const canvas = asDouble<HTMLCanvasElement>(
    Object.assign(new EventTarget(), {
      parentElement: surface,
      getBoundingClientRect: () => ({ left: 0, top: 0 })
    })
  )
  const frames: FrameRequestCallback[] = []
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    value: (callback: FrameRequestCallback) => frames.push(callback)
  })
  const noop = () => {}
  scope.run(() =>
    setupPanZoom(
      shallowRef(canvas),
      editor,
      shallowRef(null),
      noop,
      noop,
      noop,
      () => 1,
      createPanMomentum(editor, () => false)
    )
  )
  function touch(type: string, ...xs: number[]) {
    canvas.dispatchEvent(
      Object.assign(new Event(type, { cancelable: true }), {
        touches: xs.map((clientX) => ({ clientX, clientY: 100 }))
      })
    )
  }
  function gesture(type: string, scale = 1) {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      scale,
      clientX: 20,
      clientY: 40
    })
    surface.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  }
  function flush() {
    for (const callback of frames.splice(0)) callback(16)
  }
  return { editor, scope, touch, gesture, flush }
}

beforeEach(async () => {
  fixture = setup()
  await nextTick()
})

afterEach(() => {
  fixture.scope.stop()
  fixture.editor.dispose()
  if (originalFrame) Object.defineProperty(globalThis, 'requestAnimationFrame', originalFrame)
  else Reflect.deleteProperty(globalThis, 'requestAnimationFrame')
})

test('touch pinch owns the canvas even if WebKit also sends gesture events', () => {
  const { editor, touch, gesture, flush } = fixture
  touch('touchstart', 50, 150)
  gesture('gesturestart')
  touch('touchmove', 0, 200)
  gesture('gesturechange', 2)
  flush()
  expect(editor.state.zoom).toBeCloseTo(2)
  expect(editor.state.panX).toBeCloseTo(-100)
  expect(editor.state.panY).toBeCloseTo(-100)
  touch('touchend')
  gesture('gestureend')
  gesture('gesturestart')
  gesture('gesturechange', 1.2)
  flush()
  expect(editor.state.zoom).toBeCloseTo(2 * 1.2 ** PINCH_SCALE_EXPONENT)
})

test('a gesture queued before the second touch cannot overwrite a pinch', () => {
  const { editor, touch, gesture, flush } = fixture
  gesture('gesturestart')
  gesture('gesturechange', 1.1)
  touch('touchstart', 50, 150)
  touch('touchmove', 0, 200)
  flush()
  expect(editor.state.zoom).toBeCloseTo(2)
})

test('starting another trackpad gesture discards the previous queued scale', () => {
  const { editor, gesture, flush } = fixture
  gesture('gesturestart')
  gesture('gesturechange', 1.3)
  gesture('gestureend')
  gesture('gesturestart')
  flush()
  expect(editor.state.zoom).toBe(1)
})

test('a short pinch cancels queued zoom even if it ends before the next frame', () => {
  const { editor, touch, gesture, flush } = fixture
  gesture('gesturestart')
  gesture('gesturechange', 1.1)
  touch('touchstart', 50, 150)
  touch('touchmove', 0, 200)
  touch('touchend')
  flush()
  expect(editor.state.zoom).toBeCloseTo(2)
})
