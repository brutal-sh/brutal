import type { FragmentEffectRenderer } from '@open-pencil/core/canvas'

import { createFragmentRenderer, createFragmentResources, openFragmentContext } from './fragment'

function createBuffers(width: number, height: number, needsWebGL2: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const gl = openFragmentContext(canvas, false, needsWebGL2)
  const readback = document.createElement('canvas')
  const context = readback.getContext('2d')
  if (!context) {
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    throw new Error('Could not read shader effect output.')
  }
  return { canvas, gl, readback, context, resources: createFragmentResources(gl) }
}

/** Reuse a context per GLSL dialect for the effects drawn by this canvas surface. */
export function createFragmentEffectRenderer() {
  const contexts = new Map<boolean, ReturnType<typeof createBuffers>>()

  function buffersFor(width: number, height: number, needsWebGL2: boolean) {
    let buffers = contexts.get(needsWebGL2)
    if (!buffers || buffers.gl.isContextLost()) {
      buffers?.resources.dispose()
      contexts.delete(needsWebGL2)
      buffers = createBuffers(width, height, needsWebGL2)
      contexts.set(needsWebGL2, buffers)
    }
    const { canvas, readback } = buffers
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    if (readback.width !== width || readback.height !== height) {
      readback.width = width
      readback.height = height
    }
    return buffers
  }

  const draw: FragmentEffectRenderer = (shader, input, logicalSize, backdrop, paint) => {
    if (shader.error) throw new Error(shader.error)
    const { width, height, data, origin, nodeSize } = input
    const pixels = paint ? undefined : new ImageData(new Uint8ClampedArray(data), width, height)
    const backdropPixels = backdrop
      ? new ImageData(new Uint8ClampedArray(backdrop.data), backdrop.width, backdrop.height)
      : undefined
    const renderer = createFragmentRenderer(
      shader,
      logicalSize,
      pixels,
      paint ? undefined : { origin, nodeSize },
      paint?.shape && { width, height, alpha: paint.shape },
      paint?.textures &&
        new Map(
          [...paint.textures].map(([key, { width, height, data }]) => [
            key,
            new ImageData(data, width, height)
          ])
        ),
      backdropPixels
    )
    const { needsWebGL2 } = renderer
    for (let attempt = 0; attempt < 2; attempt++) {
      const { canvas, gl, resources, context } = buffersFor(width, height, needsWebGL2)
      try {
        renderer.drawStill(canvas, resources, { time: paint?.time, pointer: paint?.pointer })
        context.clearRect(0, 0, width, height)
        context.drawImage(canvas, 0, 0)
        const result = context.getImageData(0, 0, width, height)
        if (!gl.isContextLost()) return new Uint8Array(result.data)
      } catch (error) {
        if (!gl.isContextLost()) throw error
      } finally {
        renderer.dispose()
      }
    }
    throw new Error('Lost the WebGL context while drawing a shader effect.')
  }

  function destroy() {
    for (const { gl, resources } of contexts.values()) {
      resources.dispose()
      if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
    contexts.clear()
  }

  return { draw, destroy }
}

/** Run one GLSL effect on a rasterized subtree without encoding an image. */
export const drawFragmentEffect: FragmentEffectRenderer = (
  shader,
  input,
  logicalSize,
  backdrop,
  paint
) => {
  const renderer = createFragmentEffectRenderer()
  try {
    return renderer.draw(shader, input, logicalSize, backdrop, paint)
  } finally {
    renderer.destroy()
  }
}
