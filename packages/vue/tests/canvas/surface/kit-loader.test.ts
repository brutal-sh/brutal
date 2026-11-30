import { expect, mock, spyOn, test } from 'bun:test'

import type { CanvasKit } from 'canvaskit-wasm'
import { effectScope, nextTick, shallowRef } from 'vue'

import * as kit from '@open-pencil/core/canvaskit'

import { useCanvasKitLoader } from '#vue/canvas/surface/kit-loader'

import { asDouble } from '#tests/helpers/doubles'

function fixture(
  loading: Promise<CanvasKit>,
  onFailed?: (error: unknown) => void,
  {
    dimensions = { clientWidth: 640, clientHeight: 480 },
    loadFonts = () => undefined
  }: {
    dimensions?: { clientWidth: number; clientHeight: number }
    loadFonts?: () => Promise<unknown> | undefined
  } = {}
) {
  const loader = spyOn(kit, 'getCanvasKit').mockReturnValue(loading)
  const originalFrame = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame')
  const frames: FrameRequestCallback[] = []
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    value: (callback: FrameRequestCallback) => frames.push(callback)
  })
  const createSurface = mock(() => true)
  const ready = mock(() => undefined)
  const canvas = asDouble<HTMLCanvasElement>(dimensions)
  const scope = effectScope()
  const startup = scope.run(() =>
    useCanvasKitLoader({
      canvasRef: shallowRef(canvas),
      lifecycle: { destroyed: false },
      setCanvasKit: () => undefined,
      createSurface,
      loadFonts,
      renderNow: () => undefined,
      onReady: ready,
      onFailed
    })
  )
  return {
    scope,
    frames,
    notifySize: () => startup?.handleInitialSize(canvas),
    createSurface,
    ready,
    restore() {
      scope.stop()
      loader.mockRestore()
      if (originalFrame) Object.defineProperty(globalThis, 'requestAnimationFrame', originalFrame)
      else Reflect.deleteProperty(globalThis, 'requestAnimationFrame')
    }
  }
}

test('initializes a measured canvas when the browser delivers no animation frame', async () => {
  const setup = fixture(Promise.resolve(asDouble<CanvasKit>({})))
  try {
    await nextTick()
    await nextTick()
    expect(setup.frames).toHaveLength(0)
    expect(setup.createSurface).toHaveBeenCalledTimes(1)
    expect(setup.ready).toHaveBeenCalledTimes(1)
  } finally {
    setup.restore()
  }
})

test('initializes once when an unmeasured canvas receives a usable size', async () => {
  const dimensions = { clientWidth: 0, clientHeight: 0 }
  const setup = fixture(Promise.resolve(asDouble<CanvasKit>({})), undefined, { dimensions })
  try {
    await nextTick()
    expect(setup.createSurface).not.toHaveBeenCalled()
    dimensions.clientWidth = 640
    expect(setup.notifySize()).toBe(true)
    expect(setup.createSurface).not.toHaveBeenCalled()
    dimensions.clientHeight = 480
    expect(setup.notifySize()).toBe(true)
    expect(setup.notifySize()).toBe(false)
    await nextTick()
    expect(setup.createSurface).toHaveBeenCalledTimes(1)
    expect(setup.ready).toHaveBeenCalledTimes(1)
  } finally {
    setup.restore()
  }
})

for (const handlesFailure of [false, true]) {
  test(`unmount during font loading suppresses readiness (failure handler: ${handlesFailure})`, async () => {
    const failed = mock(() => undefined)
    const fonts = Promise.withResolvers<undefined>()
    const setup = fixture(
      Promise.resolve(asDouble<CanvasKit>({})),
      handlesFailure ? failed : undefined,
      { loadFonts: () => fonts.promise }
    )
    try {
      await nextTick()
      expect(setup.createSurface).toHaveBeenCalledTimes(1)
      expect(setup.ready).not.toHaveBeenCalled()
      setup.scope.stop()
      fonts.resolve(undefined)
      await nextTick()
      expect(setup.ready).not.toHaveBeenCalled()
      expect(failed).not.toHaveBeenCalled()
    } finally {
      setup.restore()
    }
  })

  test(`unmount suppresses a late CanvasKit load failure (failure handler: ${handlesFailure})`, async () => {
    const failed = mock(() => undefined)
    const setup = fixture(
      Promise.reject(new Error('Canceled CanvasKit load')),
      handlesFailure ? failed : undefined
    )
    try {
      setup.scope.stop()
      await nextTick()
      expect(setup.frames).toHaveLength(0)
      expect(setup.createSurface).not.toHaveBeenCalled()
      expect(setup.ready).not.toHaveBeenCalled()
      expect(failed).not.toHaveBeenCalled()
    } finally {
      setup.restore()
    }
  })
}
