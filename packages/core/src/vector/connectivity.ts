import type {
  VectorNetwork,
  VectorRegion,
  VectorSegment,
  VectorVertex
} from '@open-pencil/scene-graph'

import { strokeRuns } from './path-helpers'

/** Connect two open ends with a straight segment while keeping their points and handles. */
export function joinVectorEndpoints(
  network: VectorNetwork,
  start: number,
  end: number
): VectorNetwork | null {
  if (start === end || !network.vertices[start] || !network.vertices[end]) return null

  function openEndSegment(vertex: number) {
    const incident = network.segments.filter(
      (segment) => segment.start === vertex || segment.end === vertex
    )
    if (incident.length !== 1) return null
    const [segment] = incident
    return segment.start === segment.end ? null : segment
  }

  const startSegment = openEndSegment(start)
  const endSegment = openEndSegment(end)
  if (!startSegment || !endSegment || startSegment === endSegment) return null

  const added = network.segments.length
  const segments = [
    ...network.segments,
    { start, end, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }
  ]
  const closed = strokeRuns(segments).find((run) => run.closed && run.segments.includes(added))
  if (!closed) return { ...network, segments }

  // A fill imported from SVG can already close this contour implicitly. Extend that loop
  // instead of drawing it twice or changing its winding rule.
  const original = new Set(closed.segments.filter((index) => index !== added))
  const isOriginalLoop = (loop: number[]) =>
    loop.length === original.size && loop.every((index) => original.has(index))
  const regionIndex = network.regions.findIndex((region) => region.loops.some(isOriginalLoop))
  const regions = [...network.regions]
  if (regionIndex === -1) {
    regions.push({ windingRule: 'NONZERO', loops: [closed.segments] })
  } else {
    const region = regions[regionIndex]
    regions[regionIndex] = {
      ...region,
      loops: region.loops.map((loop) => (isOriginalLoop(loop) ? [...loop, added] : loop))
    }
  }
  return { ...network, segments, regions }
}

export function findConnectedComponents(network: VectorNetwork): number[][] {
  const n = network.vertices.length
  if (n === 0) return []

  const adj = new Map<number, Set<number>>()
  for (const seg of network.segments) {
    if (!adj.has(seg.start)) adj.set(seg.start, new Set())
    if (!adj.has(seg.end)) adj.set(seg.end, new Set())
    const from = adj.get(seg.start)
    const to = adj.get(seg.end)
    if (!from || !to) continue
    from.add(seg.end)
    to.add(seg.start)
  }

  const visited = new Set<number>()
  const components: number[][] = []

  for (let i = 0; i < n; i++) {
    if (visited.has(i)) continue
    const component: number[] = []
    const stack = [i]
    while (stack.length > 0) {
      const v = stack.pop()
      if (v === undefined) continue
      if (visited.has(v)) continue
      visited.add(v)
      component.push(v)
      const neighbors = adj.get(v)
      if (neighbors) {
        for (const nb of neighbors) {
          if (!visited.has(nb)) stack.push(nb)
        }
      }
    }
    components.push(component)
  }

  return components
}

/**
 * Extract a sub-network from a VectorNetwork given a set of vertex indices.
 */
export function extractSubNetwork(network: VectorNetwork, vertexIndices: number[]): VectorNetwork {
  const indexSet = new Set(vertexIndices)
  const oldToNew = new Map<number, number>()
  const newVertices: VectorVertex[] = []

  for (const idx of vertexIndices) {
    oldToNew.set(idx, newVertices.length)
    newVertices.push({ ...network.vertices[idx] })
  }

  const newSegments: VectorSegment[] = []
  const segOldToNew = new Map<number, number>()

  for (let i = 0; i < network.segments.length; i++) {
    const s = network.segments[i]
    if (indexSet.has(s.start) && indexSet.has(s.end)) {
      segOldToNew.set(i, newSegments.length)
      const start = oldToNew.get(s.start)
      const end = oldToNew.get(s.end)
      if (start === undefined || end === undefined) continue
      newSegments.push({
        start,
        end,
        tangentStart: { ...s.tangentStart },
        tangentEnd: { ...s.tangentEnd }
      })
    }
  }

  // Remap regions
  const newRegions: VectorRegion[] = []
  for (const region of network.regions) {
    const newLoops: number[][] = []
    for (const loop of region.loops) {
      const newLoop = loop
        .map((i) => segOldToNew.get(i))
        .filter((i): i is number => i !== undefined)
      if (newLoop.length >= 2) newLoops.push(newLoop)
    }
    if (newLoops.length > 0) newRegions.push({ ...region, loops: newLoops })
  }

  return { vertices: newVertices, segments: newSegments, regions: newRegions }
}
