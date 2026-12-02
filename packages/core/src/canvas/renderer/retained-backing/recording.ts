import type { SkPicture } from 'canvaskit-wasm'

import type { VisualBounds } from '@open-pencil/scene-graph/geometry'

import type { SkiaRenderer } from '#core/canvas/renderer'
import { withWorldViewport } from '#core/canvas/renderer/picture'
import { renderNodeInParts } from '#core/canvas/scene'

import type { SceneBackingBuild } from './types'

export function startBackingRecording(
  r: SkiaRenderer,
  build: SceneBackingBuild,
  childId: string,
  bounds: VisualBounds,
  counts: ReadonlyMap<string, number>
): void {
  const recorder = new r.ck.PictureRecorder()
  try {
    const rect = r.ck.LTRBRect(bounds.minX, bounds.minY, bounds.maxX, bounds.maxY)
    const canvas = recorder.beginRecording(rect)
    build.recording = {
      recorder,
      bounds,
      parts: renderNodeInParts(r, canvas, build.graph, childId, counts)
    }
  } catch (error) {
    recorder.delete()
    throw error
  }
}

function disposeBackingRecording(build: SceneBackingBuild): void {
  const recording = build.recording
  build.recording = null
  if (!recording) return
  try {
    recording.parts.return(undefined)
  } finally {
    recording.recorder.delete()
  }
}

export function continueBackingRecording(
  r: SkiaRenderer,
  build: SceneBackingBuild,
  deadline: number
): SkPicture | null {
  const recording = build.recording
  if (!recording) return null
  return withWorldViewport(r, recording.bounds, () => {
    do {
      if (recording.parts.next().done) {
        try {
          return recording.recorder.finishRecordingAsPicture()
        } finally {
          disposeBackingRecording(build)
        }
      }
    } while (performance.now() < deadline)
    return null
  })
}

export function cancelSceneBackingBuild(r: SkiaRenderer): void {
  const build = r.sceneBackingBuild
  r.sceneBackingBuild = null
  if (!build) return
  try {
    disposeBackingRecording(build)
  } finally {
    build.surface.delete()
  }
}
