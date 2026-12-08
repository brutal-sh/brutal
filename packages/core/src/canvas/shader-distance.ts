const HALF_ALPHA = 255 / 2
const CHANNELS = 4

interface MaskAxis {
  lines: number
  samples: number
  lineStride: number
  sampleStride: number
  unitsPerSample: number
}

function squaredDistancesAlongLines(
  alpha: Uint8Array,
  distances: Float64Array,
  axis: MaskAxis,
  crossings: Float64Array
): void {
  for (let line = 0; line < axis.lines; line++) {
    const start = line * axis.lineStride
    let count = 0
    let previous = 0
    for (let sample = 0; sample <= axis.samples; sample++) {
      // Treat the samples immediately outside the mask as transparent.
      const current = sample === axis.samples ? 0 : alpha[start + sample * axis.sampleStride]
      if (previous > HALF_ALPHA !== current > HALF_ALPHA) {
        crossings[count++] = sample - 1 + (HALF_ALPHA - previous) / (current - previous)
      }
      previous = current
    }

    let nearest = 0
    for (let sample = 0; sample < axis.samples; sample++) {
      while (nearest + 1 < count && sample > (crossings[nearest] + crossings[nearest + 1]) / 2)
        nearest++
      const delta = (sample - crossings[nearest]) * axis.unitsPerSample
      distances[start + sample * axis.sampleStride] = count === 0 ? Infinity : delta * delta
    }
  }
}

/** Lower envelope of the sampled parabola costs along the perpendicular axis. */
function mergePerpendicularDistances(
  distances: Float64Array,
  field: Float32Array,
  axis: MaskAxis,
  sites: Int32Array,
  starts: Float64Array
): void {
  const weight = axis.unitsPerSample * axis.unitsPerSample
  for (let line = 0; line < axis.lines; line++) {
    const start = line * axis.lineStride
    let count = 0
    for (let sample = 0; sample < axis.samples; sample++) {
      const cost = distances[start + sample * axis.sampleStride]
      if (cost === Infinity) continue
      let first = -Infinity
      while (count > 0) {
        const previous = sites[count - 1]
        const previousCost = distances[start + previous * axis.sampleStride]
        first = (previous + sample) / 2 + (cost - previousCost) / (2 * weight * (sample - previous))
        if (first > starts[count - 1]) break
        count--
      }
      sites[count] = sample
      starts[count] = count === 0 ? -Infinity : first
      count++
    }
    if (count === 0) continue

    let nearest = 0
    for (let sample = 0; sample < axis.samples; sample++) {
      while (nearest + 1 < count && starts[nearest + 1] < sample) nearest++
      const site = sites[nearest]
      const delta = sample - site
      const cost = distances[start + site * axis.sampleStride]
      const output = (start + sample * axis.sampleStride) * CHANNELS
      field[output] = Math.min(field[output], Math.sqrt(cost + weight * delta * delta))
    }
  }
}

function writeGradients(field: Float32Array, width: number, height: number): void {
  for (let y = 0; y < height; y++) {
    const above = Math.max(0, y - 1)
    const below = Math.min(height - 1, y + 1)
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - 1)
      const right = Math.min(width - 1, x + 1)
      const output = (y * width + x) * CHANNELS
      const dx =
        (field[(y * width + right) * CHANNELS] - field[(y * width + left) * CHANNELS]) /
        Math.max(1, right - left)
      const dy =
        (field[(above * width + x) * CHANNELS] - field[(below * width + x) * CHANNELS]) /
        Math.max(1, below - above)
      const length = Math.hypot(dx, dy)
      field[output + 1] = length ? dx / length : 0
      field[output + 2] = length ? dy / length : 0
      field[output + 3] = 1
    }
  }
}

/**
 * Distance to the sampled 50% alpha contour in O(width × height) time.
 * The samples on the contour are the interpolated crossings of grid edges.
 * Returns top-to-bottom RGBA floats, with positive logical distance inside in R.
 * GB is the unit direction of increasing distance in GLSL texel space (+x right,
 * +y up), or zero at a flat sample. A is one.
 */
export function shapeDistanceField(
  alpha: Uint8Array,
  width: number,
  height: number,
  logicalWidth: number,
  logicalHeight: number
): Float32Array {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height !== alpha.length
  )
    throw new RangeError('Shape distance mask dimensions must match its alpha bytes.')

  const diagonal = Math.fround(Math.hypot(logicalWidth, logicalHeight))
  if (
    !Number.isFinite(diagonal) ||
    Math.fround(logicalWidth) <= 0 ||
    Math.fround(logicalHeight) <= 0
  )
    throw new RangeError('Shape distance logical dimensions must be finite and positive.')

  const rows = {
    lines: height,
    samples: width,
    lineStride: width,
    sampleStride: 1,
    unitsPerSample: logicalWidth / width
  }
  const columns = {
    lines: width,
    samples: height,
    lineStride: 1,
    sampleStride: width,
    unitsPerSample: logicalHeight / height
  }
  const maxSamples = Math.max(width, height)
  const field = new Float32Array(alpha.length * CHANNELS)
  // An empty mask has no alpha crossing. Use its finite diagonal for the distance.
  field.fill(diagonal)
  const distances = new Float64Array(alpha.length)
  const crossings = new Float64Array(maxSamples + 1)
  const sites = new Int32Array(maxSamples)
  const starts = new Float64Array(maxSamples)

  squaredDistancesAlongLines(alpha, distances, rows, crossings)
  mergePerpendicularDistances(distances, field, columns, sites, starts)
  squaredDistancesAlongLines(alpha, distances, columns, crossings)
  mergePerpendicularDistances(distances, field, rows, sites, starts)

  for (let index = 0; index < alpha.length; index++) {
    if (alpha[index] < HALF_ALPHA) field[index * CHANNELS] *= -1
  }
  writeGradients(field, width, height)
  return field
}
