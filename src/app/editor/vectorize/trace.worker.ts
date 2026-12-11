import tracer from 'imagetracerjs'

function samplePalette(data: Uint8ClampedArray) {
  const bins = new Map<number, { r: number; g: number; b: number; a: number; count: number }>()
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i],
      g = data[i + 1],
      b = data[i + 2],
      a = data[i + 3]
    const key = a ? 1 + (((r >> 5) << 11) | ((g >> 5) << 8) | ((b >> 5) << 5) | (a >> 3)) : 0
    const bin = bins.get(key)
    if (!bin) {
      bins.set(key, { r, g, b, a, count: 1 })
      continue
    }
    bin.r += r
    bin.g += g
    bin.b += b
    bin.a += a
    bin.count++
  }
  return [...bins.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 48)
    .map(({ r, g, b, a, count }) => ({
      r: Math.floor(r / count),
      g: Math.floor(g / count),
      b: Math.floor(b / count),
      a: Math.floor(a / count)
    }))
}

const OPAQUE_ALPHA = 245

function overlapCoveredPixels(
  image: ReturnType<typeof tracer.colorquantization>,
  layer: number,
  pixels: ImageData
) {
  if (image.palette[layer].a < OPAQUE_ALPHA) return image
  const rows = image.array
  const array = rows.map((row, y) =>
    row.map((color, x) => {
      // Extend beneath a later opaque neighbor. The padding around the indexed image is -1.
      if (color <= layer || image.palette[color].a < OPAQUE_ALPHA) return color
      if (pixels.data[((y - 1) * pixels.width + x - 1) * 4 + 3] !== 255) return color
      const touches =
        row[x - 1] === layer ||
        row[x + 1] === layer ||
        rows[y - 1][x] === layer ||
        rows[y + 1][x] === layer
      return touches ? layer : color
    })
  )
  return { array, palette: image.palette }
}

self.onmessage = ({ data }: MessageEvent<ImageData>) => {
  const options = tracer.checkoptions({
    pal: samplePalette(data.data),
    strokewidth: 0,
    pathomit: 1,
    ltres: 0.25,
    qtres: 0.25,
    colorquantcycles: 3
  })
  const image = tracer.colorquantization(data, options)
  const layers = image.palette.map((_, color) => {
    const edges = tracer.layeringstep(overlapCoveredPixels(image, color, data), color)
    const contours = tracer.internodes(tracer.pathscan(edges, options.pathomit), options)
    return tracer.batchtracepaths(contours, options.ltres, options.qtres)
  })
  const svg = tracer.getsvgstring(
    { layers, palette: image.palette, width: data.width, height: data.height },
    options
  )
  self.postMessage(svg, { transfer: [] })
}
