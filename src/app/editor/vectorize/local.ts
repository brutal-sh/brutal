import { applyImageFill } from '@open-pencil/core/canvas'
import type { SceneNode } from '@open-pencil/scene-graph'
import { imageSize } from '@open-pencil/scene-graph/images'

import type { EditorStore } from '@/app/editor/active-store'
import { abortPending } from '@/app/runtime/deferred'

function tracePixels(image: ImageData, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted()
  const worker = new Worker(new URL('./trace.worker.ts', import.meta.url), { type: 'module' })
  const result = new Promise<string>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<string>) => resolve(data)
    worker.onerror = () => reject(new Error('Local image tracing failed'))
    worker.postMessage(image, [image.data.buffer])
  })
  return abortPending(result, signal).finally(() => worker.terminate())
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

function placedPixels(store: EditorStore, node: SceneNode, bytes: Uint8Array): ImageData {
  const renderer = store.renderer
  const size = imageSize(bytes)
  if (!renderer || !size || node.width <= 0 || node.height <= 0)
    throw new Error('Could not render the image for tracing')
  const { ck } = renderer
  const edge = Math.min(768, Math.max(size.width, size.height))
  const scale = edge / Math.max(node.width, node.height)
  const width = Math.max(1, Math.round(node.width * scale))
  const height = Math.max(1, Math.round(node.height * scale))
  const surface = ck.MakeSurface(width, height)
  if (!surface) throw new Error('Could not create the trace surface')
  const paint = new ck.Paint()
  const previewMode = renderer.viewportImageRendering
  try {
    renderer.viewportImageRendering = false
    const fill = node.fills[0]
    if (!applyImageFill(renderer, fill, node, store.graph, paint))
      throw new Error('Could not decode the image')
    paint.setAlphaf(fill.visible ? fill.opacity : 0)
    const canvas = surface.getCanvas()
    canvas.clear(ck.TRANSPARENT)
    canvas.scale(width / node.width, height / node.height)
    canvas.drawRect(ck.LTRBRect(0, 0, node.width, node.height), paint)
    const pixels = canvas.readPixels(0, 0, {
      width,
      height,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB
    })
    if (!(pixels instanceof Uint8Array)) throw new Error('Could not read the image pixels')
    return new ImageData(new Uint8ClampedArray(pixels), width, height)
  } finally {
    renderer.viewportImageRendering = previewMode
    paint.delete()
    surface.dispose()
  }
}

export async function traceLocalImage(
  store: EditorStore,
  node: SceneNode,
  bytes: Uint8Array,
  signal: AbortSignal
): Promise<string> {
  signal.throwIfAborted()
  return groupPaints(await tracePixels(placedPixels(store, node, bytes), signal))
}
