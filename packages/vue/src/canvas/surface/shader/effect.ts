import type { FragmentEffectRenderer } from '@open-pencil/core/canvas'

import { createFragmentRenderer, openFragmentContext } from './fragment'

function createBuffers(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const gl = openFragmentContext(canvas, false)
  if (!gl) throw new Error('WebGL is unavailable.')
  const readback = document.createElement('canvas')
  const context = readback.getContext('2d')
  if (!context) {
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    throw new Error('Could not read shader effect output.')
  }
  return { canvas, gl, readback, context }
}

/** Reuse one WebGL context for the effects drawn by this canvas surface. */
export function createFragmentEffectRenderer() {
  let buffers: ReturnType<typeof createBuffers> | undefined

  const draw: FragmentEffectRenderer = (shader, input, logicalSize) => {
    if (shader.error) throw new Error(shader.error)
    const { width, height, data } = input
    if (!buffers || buffers.gl.isContextLost()) buffers = createBuffers(width, height)
    const { canvas, gl, readback, context } = buffers
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    if (readback.width !== width || readback.height !== height) {
      readback.width = width
      readback.height = height
    }
    const pixels = new ImageData(new Uint8ClampedArray(data), width, height)
    const renderer = createFragmentRenderer(shader, logicalSize, pixels)
    try {
      renderer.drawStill(canvas, gl)
      context.clearRect(0, 0, width, height)
      context.drawImage(canvas, 0, 0)
      return new Uint8Array(context.getImageData(0, 0, width, height).data)
    } finally {
      renderer.dispose()
    }
  }

  function destroy() {
    const gl = buffers?.gl
    if (gl && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext()
    buffers = undefined
  }

  return { draw, destroy }
}

/** Run one GLSL effect on a rasterized subtree without encoding an image. */
export const drawFragmentEffect: FragmentEffectRenderer = (shader, input, logicalSize) => {
  const renderer = createFragmentEffectRenderer()
  try {
    return renderer.draw(shader, input, logicalSize)
  } finally {
    renderer.destroy()
  }
}
