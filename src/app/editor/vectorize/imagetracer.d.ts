declare module 'imagetracerjs' {
  import type { Vector } from '@open-pencil/scene-graph/primitives'

  type PaletteColor = Record<'r' | 'g' | 'b' | 'a', number>
  interface IndexedImage {
    array: number[][]
    palette: PaletteColor[]
  }
  interface TraceOptions {
    pal: PaletteColor[]
    strokewidth: number
    pathomit: number
    ltres: number
    qtres: number
    colorquantcycles: number
  }
  interface Contour<T> {
    points: T[]
    isholepath: boolean
    holechildren: number[]
  }
  type IndexedContour = Contour<Vector & { t: number }>
  type SmoothContour = Contour<Vector & { linesegment: number }>
  interface TracedContour {
    segments: { type: 'L' | 'Q'; x1: number; y1: number; x2: number; y2: number }[]
    isholepath: boolean
    holechildren: number[]
  }
  const tracer: {
    checkoptions(options: TraceOptions): TraceOptions
    colorquantization(image: ImageData, options: TraceOptions): IndexedImage
    layeringstep(image: IndexedImage, color: number): number[][]
    pathscan(layer: number[][], omit: number): IndexedContour[]
    internodes(contours: IndexedContour[], options: TraceOptions): SmoothContour[]
    batchtracepaths(contours: SmoothContour[], ltres: number, qtres: number): TracedContour[]
    getsvgstring(
      data: { layers: TracedContour[][]; palette: PaletteColor[]; width: number; height: number },
      options: TraceOptions
    ): string
  }
  export default tracer
}
