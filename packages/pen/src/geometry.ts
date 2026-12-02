import type { ArcData, VectorNetwork, WindingRule } from '@open-pencil/scene-graph'
import { parseSVGPath } from '@open-pencil/scene-graph/parse-path'
import { cloneVectorNetwork } from '@open-pencil/scene-graph/vector-network'

import type { PenNode } from './schema'
import { resolveNumber, type VarContext } from './variables'

const DEGREES = Math.PI / 180

/**
 * An ellipse's arc. pen.dev measures `startAngle` counter-clockwise from the right and sweeps
 * counter-clockwise for a positive `sweepAngle`; the scene graph measures clockwise.
 */
export function ellipseArc(pen: PenNode, ctx: VarContext): ArcData | null {
  if (pen.innerRadius === undefined && pen.startAngle === undefined && pen.sweepAngle === undefined)
    return null
  const start = resolveNumber(pen.startAngle, ctx)
  const sweep = Math.max(-360, Math.min(360, resolveNumber(pen.sweepAngle, ctx, 360)))
  return {
    startingAngle: -start * DEGREES,
    endingAngle: -(start + sweep) * DEGREES,
    innerRadius: Math.max(0, Math.min(1, resolveNumber(pen.innerRadius, ctx)))
  }
}

type ViewBox = [x: number, y: number, width: number, height: number]

function networkBounds(network: VectorNetwork): ViewBox {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const { x, y } of network.vertices) {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  return [minX, minY, maxX - minX, maxY - minY]
}

/**
 * A path's geometry in its box. `viewBox` is the region of the path's coordinates that fills the
 * box; without one, the geometry's own bounds do. An axis the geometry has no extent on is not
 * scaled, so a straight line keeps its place.
 */
function fitPathNetwork(network: VectorNetwork, pen: PenNode, width: number, height: number) {
  if (network.vertices.length === 0) return network
  const [vx, vy, vw, vh] = pen.viewBox ?? networkBounds(network)
  const sx = vw > 0 ? width / vw : 1
  const sy = vh > 0 ? height / vh : 1
  for (const vertex of network.vertices) {
    vertex.x = (vertex.x - vx) * sx
    vertex.y = (vertex.y - vy) * sy
  }
  for (const segment of network.segments) {
    // The parser or clone already gave this network its own tangent objects.
    segment.tangentStart.x *= sx
    segment.tangentStart.y *= sy
    segment.tangentEnd.x *= sx
    segment.tangentEnd.y *= sy
  }
  return network
}

type PathUse = { remaining: number; template?: VectorNetwork }

function pathWindingRule(pen: PenNode): WindingRule {
  return pen.fillRule === 'evenodd' ? 'EVENODD' : 'NONZERO'
}

/** Keep a parsed template only until the last layer that needs that geometry. */
export function createPathNetworkBuilder(nodes: Iterable<PenNode>) {
  const uses: Record<WindingRule, Map<string, PathUse>> = {
    NONZERO: new Map(),
    EVENODD: new Map()
  }
  for (const node of nodes) {
    if (node.type !== 'path' || !node.geometry) continue
    const paths = uses[pathWindingRule(node)]
    const usage = paths.get(node.geometry)
    if (usage) usage.remaining++
    else paths.set(node.geometry, { remaining: 1 })
  }
  return (pen: PenNode, width: number, height: number): VectorNetwork | null => {
    const geometry = pen.geometry
    if (!geometry) return null
    const rule = pathWindingRule(pen)
    const paths = uses[rule]
    const usage = paths.get(geometry)
    const network =
      usage?.template ?? parseSVGPath(geometry, rule, { preserveSubpathTopology: true })
    if (usage) {
      usage.remaining--
      if (usage.remaining > 0) {
        usage.template = network
        return fitPathNetwork(cloneVectorNetwork(network), pen, width, height)
      }
      paths.delete(geometry)
    }
    return fitPathNetwork(network, pen, width, height)
  }
}
