import Matrix, { type Mat3 } from '@open-pencil/scene-graph/matrix'
import type { Size, Vector } from '@open-pencil/scene-graph/primitives'

export interface ShaderPointerState {
  worldToLocal?: Mat3
  pointer?: Vector
  timed: boolean
  logicalSize: Size
  /** Last frame timestamp. A replacement has a fresh renderer and an inherited clock. */
  drawnAt: number
}

/** Bind input in logical shader coordinates. A stationary pointer-only fill can sleep. */
export function needsShaderFrame(
  player: ShaderPointerState,
  world: Vector | undefined,
  delta: number
): boolean {
  if (!player.worldToLocal) return true
  const center = { x: player.logicalSize.width / 2, y: player.logicalSize.height / 2 }
  const local = world && Matrix.mapPoint(player.worldToLocal, world)
  const target = local ? { x: local.x, y: player.logicalSize.height - local.y } : center
  const previous = player.pointer ?? center
  const dx = previous.x - target.x
  const dy = previous.y - target.y
  if (player.drawnAt && !player.timed && dx === 0 && dy === 0) return false
  // The replacement's first delta synchronizes its clock. Pointer easing resumes next frame.
  const decay = player.drawnAt === 0 ? 1 : Math.exp(-5 * delta)
  player.pointer =
    Math.abs(dx) + Math.abs(dy) < 0.01
      ? target
      : { x: target.x + dx * decay, y: target.y + dy * decay }
  return true
}
