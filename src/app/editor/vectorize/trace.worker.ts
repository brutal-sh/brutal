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

self.onmessage = ({ data }: MessageEvent<ImageData>) => {
  self.postMessage(
    tracer.imagedataToSVG(data, {
      pal: samplePalette(data.data),
      strokewidth: 0,
      pathomit: 1,
      ltres: 0.25,
      qtres: 0.25,
      colorquantcycles: 3
    }),
    { transfer: [] }
  )
}
