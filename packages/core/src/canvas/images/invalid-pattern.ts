import type { Paint } from 'canvaskit-wasm'

import type { SkiaRenderer } from '#core/canvas/renderer'

const INVALID_IMAGE_PATTERN = `
half4 main(float2 p) {
  float2 cell = floor(p / 8.0);
  half shade = mix(0.62, 0.82, half(mod(cell.x + cell.y, 2.0)));
  return half4(shade, shade, shade, 1.0);
}
`

/** Draw a diagnostic clipped by the same shape as the image, without installing image bytes. */
export function applyInvalidImagePattern(r: SkiaRenderer, paint: Paint): boolean {
  const effect = (r.invalidImageEffect ??= r.ck.RuntimeEffect.Make(INVALID_IMAGE_PATTERN))
  if (!effect) return false
  const shader = effect.makeShader([])
  try {
    paint.setShader(shader)
  } finally {
    shader.delete()
  }
  return true
}
