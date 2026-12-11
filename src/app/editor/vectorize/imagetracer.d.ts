declare module 'imagetracerjs' {
  type PaletteColor = Record<'r' | 'g' | 'b' | 'a', number>
  const tracer: {
    imagedataToSVG(
      image: ImageData,
      options: {
        pal: PaletteColor[]
        strokewidth: number
        pathomit: number
        ltres: number
        qtres: number
        colorquantcycles: number
      }
    ): string
  }
  export default tracer
}
