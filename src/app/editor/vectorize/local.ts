function tracePixels(image: ImageData): Promise<string> {
  const worker = new Worker(new URL('./trace.worker.ts', import.meta.url), { type: 'module' })
  return new Promise<string>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<string>) => resolve(data)
    worker.onerror = () => reject(new Error('Local image tracing failed'))
    worker.postMessage(image, [image.data.buffer])
  }).finally(() => worker.terminate())
}

function groupPaints(svg: string): string {
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
  const paths = new Map<string, { first: Element; contours: string[] }>()
  for (const path of Array.from(root.querySelectorAll('path'))) {
    const opacity = path.getAttribute('opacity') ?? '1'
    if (Number(opacity) === 0) {
      path.remove()
      continue
    }
    const key = [path.getAttribute('fill'), opacity].join('/')
    const d = path.getAttribute('d') ?? ''
    const group = paths.get(key)
    if (group) {
      group.contours.push(d)
      path.remove()
    } else {
      path.removeAttribute('stroke')
      path.removeAttribute('stroke-width')
      path.removeAttribute('opacity')
      path.setAttribute('fill-opacity', opacity)
      paths.set(key, { first: path, contours: [d] })
    }
  }
  for (const { first, contours } of paths.values()) first.setAttribute('d', contours.join(' '))
  return new XMLSerializer().serializeToString(root)
}

export async function traceLocalImage(bytes: Uint8Array): Promise<string> {
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
  const canvas = document.createElement('canvas')
  try {
    const scale = Math.min(1, 768 / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Could not read the image pixels')
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return groupPaints(await tracePixels(ctx.getImageData(0, 0, canvas.width, canvas.height)))
  } finally {
    bitmap.close()
  }
}
