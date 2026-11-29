import { isLegacyStroke } from './paints'
import type { PenDocument, PenOverride, PenPaint, PenPaints } from './schema'

/** Project image paths without altering the authored paint, layout, or instance overrides. */
export function mapPenImagePaths(
  design: PenDocument,
  resolve: (url: string) => string
): PenDocument {
  function paint(value: PenPaint): PenPaint {
    if (typeof value !== 'object' || value.type !== 'image' || typeof value.url !== 'string')
      return value
    return { ...value, url: resolve(value.url) }
  }
  function paints(value: PenPaints | undefined): PenPaints | undefined {
    if (Array.isArray(value)) return value.map(paint)
    return value === undefined ? undefined : paint(value)
  }
  function visit<T extends PenOverride>(node: T): T {
    return {
      ...node,
      ...(node.fill !== undefined && { fill: paints(node.fill) }),
      ...(node.stroke !== undefined && {
        stroke: isLegacyStroke(node.stroke)
          ? { ...node.stroke, fill: paints(node.stroke.fill) }
          : paints(node.stroke)
      }),
      ...(node.children && { children: node.children.map(visit) }),
      ...(node.descendants && {
        descendants: Object.fromEntries(
          Object.entries(node.descendants).map(([key, override]) => [key, visit(override)])
        )
      })
    }
  }
  return { ...design, children: design.children.map(visit) }
}
