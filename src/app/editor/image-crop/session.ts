import { shallowRef } from 'vue'

import { getNodeEditCapability, type Editor } from '@open-pencil/core'
import { makeImageFillLocalMatrix } from '@open-pencil/core/canvas'
import type { Fill, SceneNode } from '@open-pencil/scene-graph'
import { coverImageTransform } from '@open-pencil/scene-graph/images'
import Matrix from '@open-pencil/scene-graph/matrix'
import type { Size, Vector } from '@open-pencil/scene-graph/primitives'

import {
  cropImageMatrix,
  reframeCrop,
  resizeCrop,
  translatedImage,
  type CropGesture
} from './geometry'

function cropTransform(fill: Fill, node: SceneNode, image: Size) {
  if (
    fill.imageScaleMode === 'CROP' &&
    fill.imageTransform &&
    cropImageMatrix(fill.imageTransform, node)
  )
    return fill.imageTransform

  // Use the same cover placement the canvas draws, including the image's existing rotation.
  if (fill.imageRotation) {
    const placed = makeImageFillLocalMatrix(
      { ...fill, imageScaleMode: 'FILL' },
      node,
      image.width,
      image.height
    )
    const unplace = Matrix.invert(placed)
    if (unplace) {
      const [m00, m01, m02, m10, m11, m12] = Matrix.multiply(
        Matrix.scaled(1 / image.width, 1 / image.height),
        unplace,
        Matrix.scaled(node.width, node.height)
      )
      return { m00, m01, m02, m10, m11, m12 }
    }
  }
  return coverImageTransform(node.width, node.height, image.width, image.height)
}

export function createImageCropSession(editor: Editor) {
  const target = shallowRef<{ nodeId: string; index: number; image: Size } | null>(null)
  let preview: ReturnType<Editor['beginNodePreview']> | undefined
  let focusTrigger: (() => void) | undefined

  function finish(apply = false, restoreFocus = false) {
    const current = preview
    const restore = focusTrigger
    focusTrigger = undefined
    target.value = null
    preview = undefined
    if (apply) current?.commit()
    else current?.cancel()
    if (restoreFocus) restore?.()
  }

  for (const event of ['selection:changed', 'page:changed', 'graph:replaced'] as const) {
    editor.onEditorEvent(event, () => finish())
  }
  editor.onEditorEvent('node:deleted', (id) => {
    if (target.value?.nodeId === id) finish()
  })

  function getCrop() {
    const active = target.value
    if (!active || !preview || preview.closed || editor.state.readOnly) return null
    const node = editor.graph.getNode(active.nodeId)
    const fill = node?.fills[active.index]
    if (!node || fill?.type !== 'IMAGE' || !fill.imageHash) return null
    const parent = node.parentId ? editor.graph.getNode(node.parentId) : null
    const canReframe =
      node.type === 'RECTANGLE' &&
      node.childIds.length === 0 &&
      (!parent || parent.layoutMode === 'NONE' || node.layoutPositioning === 'ABSOLUTE')
    return {
      node,
      fill,
      canReframe,
      image: active.image,
      transform: cropTransform(fill, node, active.image)
    }
  }

  function start(nodeId: string, index: number, image: Size, restoreFocus: () => void) {
    finish()
    const node = editor.graph.getNode(nodeId)
    const fill = node?.fills[index]
    if (
      !node ||
      node.locked ||
      node.width < 1 ||
      node.height < 1 ||
      editor.state.selectedIds.size !== 1 ||
      !editor.state.selectedIds.has(nodeId) ||
      editor.state.readOnly ||
      !getNodeEditCapability(editor.graph, nodeId).editable ||
      fill?.type !== 'IMAGE' ||
      !fill.visible ||
      !fill.imageHash
    )
      return
    preview = editor.beginNodePreview('Crop image', { ownStep: true })
    focusTrigger = restoreFocus
    target.value = { nodeId, index, image }
    if (fill.imageScaleMode !== 'CROP' || !fill.imageTransform) {
      update({ ...fill, imageScaleMode: 'CROP', imageTransform: cropTransform(fill, node, image) })
    }
  }

  function update(fill: Fill, bounds?: Pick<SceneNode, 'x' | 'y' | 'width' | 'height'>) {
    const active = target.value
    const node = active && editor.graph.getNode(active.nodeId)
    if (!active || !node || preview?.closed) return
    preview?.update(node.id, {
      ...bounds,
      fills: node.fills.map((current, index) => (index === active.index ? fill : current))
    })
  }

  function move(
    original: NonNullable<ReturnType<typeof getCrop>>,
    gesture: CropGesture,
    delta: Vector
  ) {
    if (!target.value) return
    const { node, fill, transform, canReframe } = original
    if (delta.x === 0 && delta.y === 0) {
      const { x, y, width, height } = node
      update(fill, gesture !== 'image' && canReframe ? { x, y, width, height } : undefined)
      return
    }
    if (gesture === 'image' || !canReframe) {
      update({
        ...fill,
        imageScaleMode: 'CROP',
        imageTransform: translatedImage(transform, node, delta)
      })
      return
    }

    const rect =
      gesture === 'frame'
        ? { x: delta.x, y: delta.y, width: node.width, height: node.height }
        : resizeCrop(node, gesture.corner, delta)
    const next = reframeCrop(node, transform, rect)
    update({ ...fill, imageScaleMode: 'CROP', imageTransform: next.transform }, next.bounds)
  }

  function reset() {
    const crop = getCrop()
    if (!crop) return
    const { node, fill, transform, canReframe } = crop
    const imageMatrix = cropImageMatrix(transform, node)
    const resetFill = { ...fill, imageScaleMode: 'FILL', imageTransform: undefined } satisfies Fill
    if (canReframe && imageMatrix && transform.m01 === 0 && transform.m10 === 0) {
      const origin = Matrix.mapPoint(imageMatrix, { x: 0, y: 0 })
      const far = Matrix.mapPoint(imageMatrix, { x: 1, y: 1 })
      const width = far.x - origin.x
      const height = far.y - origin.y
      if (width >= 1 && height >= 1) {
        const { bounds } = reframeCrop(node, transform, { ...origin, width, height })
        update(resetFill, bounds)
        return
      }
    }
    update(resetFill)
  }

  return { target, getCrop, start, move, reset, finish }
}
