import { sha1 } from '@noble/hashes/legacy.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'

import {
  CORNER_FIELDS,
  SIZE_FIELDS,
  STROKE_FIELDS,
  TEXT_LAYOUT_FIELDS,
  TEXT_SHAPING_FIELDS,
  TRANSFORM_FIELDS
} from '../fields'
import type { SceneGraph } from '../graph'
import type { SceneNode } from '../types'
import { fragmentUniforms } from './fragment'
import type { FragmentShader } from './schema'

const OUTLINE_FIELDS = [
  'type',
  ...SIZE_FIELDS,
  ...CORNER_FIELDS,
  'vectorNetwork',
  'fillGeometry',
  'strokeGeometry',
  'arcData',
  'pointCount',
  'starInnerRadius',
  'shapeWithTextType',
  'booleanOperation'
] as const satisfies readonly (keyof SceneNode)[]

const GLYPH_FIELDS = [
  ...TEXT_SHAPING_FIELDS,
  ...TEXT_LAYOUT_FIELDS,
  'textLanguage',
  'textTruncation',
  'leadingTrim'
] as const satisfies readonly (keyof SceneNode)[]

const OPERAND_FIELDS = [...TRANSFORM_FIELDS, 'visible', 'fills', 'strokes'] as const

export function shaderUsesShapeDistance(shader: FragmentShader): boolean {
  if (!/@sdf\b/.test(shader.source)) return false
  try {
    return fragmentUniforms(shader.source).some(
      (uniform) => uniform.type === 'sampler2D' && uniform.automatic === 'sdf'
    )
  } catch {
    // Compilation reports unsupported shader sources in the usual diagnostics.
    return false
  }
}

export function changesShaderShape(changes: Partial<SceneNode>): boolean {
  return (
    OUTLINE_FIELDS.some((field) => field in changes) ||
    GLYPH_FIELDS.some((field) => field in changes) ||
    STROKE_FIELDS.some((field) => field in changes) ||
    OPERAND_FIELDS.some((field) => field in changes)
  )
}

type ShapeGraph = Pick<SceneGraph, 'getNode'>

function strokeShape(node: SceneNode) {
  return node.strokes
    .filter((stroke) => stroke.visible)
    .map(({ weight, align, cap, join, dashPattern }) => [weight, align, cap, join, dashPattern])
}

function shapeParts(node: SceneNode, graph: ShapeGraph, operand = false): unknown[] {
  const parts: unknown[] = OUTLINE_FIELDS.map((field) => node[field])
  if (node.type === 'TEXT') parts.push(GLYPH_FIELDS.map((field) => node[field]))
  if (node.type === 'LINE' || operand) {
    parts.push(
      STROKE_FIELDS.map((field) => node[field]),
      strokeShape(node)
    )
  }
  if (operand) {
    parts.push(
      TRANSFORM_FIELDS.map((field) => node[field]),
      node.fills.some((fill) => fill.visible),
      node.fills.some((fill) => fill.visible && fill.type === 'IMAGE')
    )
  }
  if (
    node.type === 'BOOLEAN_OPERATION' ||
    (operand && ['GROUP', 'FRAME', 'COMPONENT', 'INSTANCE'].includes(node.type))
  ) {
    parts.push(
      node.childIds.flatMap((id) => {
        const child = graph.getNode(id)
        return child?.visible ? [shapeParts(child, graph, true)] : []
      })
    )
  }
  return parts
}

/** Fingerprint of the layer-local outline and the ordered operands of a boolean shape. */
export function shaderShapeKey(node: SceneNode, graph: ShapeGraph): string {
  return bytesToHex(sha1(utf8ToBytes(JSON.stringify(shapeParts(node, graph)))))
}
