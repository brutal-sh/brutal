import * as v from 'valibot'

import { MAX_MESH_DIMENSION } from '@open-pencil/scene-graph/constants'
import {
  MAX_FRAGMENT_SOURCE_LENGTH,
  MAX_FRAGMENT_ERROR_LENGTH,
  shaderUniformValueSchema
} from '@open-pencil/scene-graph/shaders'

import { numSchema, boolSchema, strSchema, type SchemaMode } from '../fields/schema'

const paintBase = {
  enabled: v.optional(boolSchema),
  blendMode: v.optional(strSchema)
}

const shaderFields = {
  url: v.pipe(v.string(), v.maxLength(16384)),
  uniforms: v.optional(v.record(v.string(), shaderUniformValueSchema)),
  /** Brutal source snapshot; Pen uses the ordinary URL beside it. */
  openPenSource: v.optional(v.pipe(v.string(), v.maxLength(MAX_FRAGMENT_SOURCE_LENGTH))),
  openPenShaderError: v.optional(
    v.pipe(v.string(), v.nonEmpty(), v.maxLength(MAX_FRAGMENT_ERROR_LENGTH))
  )
}

function basicPaints({ object, choice }: SchemaMode) {
  const colorPaintSchema = object({
    type: v.literal('color'),
    ...paintBase,
    color: strSchema
  })

  const gradientPaintSchema = object({
    type: v.literal('gradient'),
    ...paintBase,
    gradientType: v.optional(strSchema),
    opacity: v.optional(numSchema),
    center: v.optional(object({ x: v.optional(v.number()), y: v.optional(v.number()) })),
    size: v.optional(object({ width: v.optional(numSchema), height: v.optional(numSchema) })),
    rotation: v.optional(numSchema),
    colors: v.optional(v.array(object({ color: strSchema, position: numSchema })))
  })

  const imagePaintSchema = object({
    type: v.literal('image'),
    ...paintBase,
    opacity: v.optional(numSchema),
    url: v.optional(strSchema),
    mode: v.optional(choice(['cover', 'contain', 'stretch'])),
    transform: v.optional(
      v.tuple([v.number(), v.number(), v.number(), v.number(), v.number(), v.number()])
    )
  })

  return { colorPaintSchema, gradientPaintSchema, imagePaintSchema }
}

function meshPaint({ object }: SchemaMode) {
  const meshDimensionSchema = v.pipe(
    v.number(),
    v.integer(),
    v.minValue(2),
    v.maxValue(MAX_MESH_DIMENSION)
  )
  const meshVectorSchema = v.tuple([v.pipe(v.number(), v.finite()), v.pipe(v.number(), v.finite())])
  const meshPointSchema = v.union([
    meshVectorSchema,
    object({
      position: meshVectorSchema,
      leftHandle: v.optional(meshVectorSchema),
      rightHandle: v.optional(meshVectorSchema),
      topHandle: v.optional(meshVectorSchema),
      bottomHandle: v.optional(meshVectorSchema)
    })
  ])
  const penMeshPaintSchema = v.pipe(
    object({
      type: v.literal('mesh_gradient'),
      ...paintBase,
      opacity: v.optional(numSchema),
      columns: v.optional(meshDimensionSchema),
      rows: v.optional(meshDimensionSchema),
      colors: v.optional(v.pipe(v.array(strSchema), v.maxLength(MAX_MESH_DIMENSION ** 2))),
      points: v.optional(v.pipe(v.array(meshPointSchema), v.maxLength(MAX_MESH_DIMENSION ** 2)))
    }),
    v.check((mesh) => {
      const count = (mesh.columns ?? 3) * (mesh.rows ?? 3)
      return (
        (!mesh.colors || mesh.colors.length === count) &&
        (!mesh.points || mesh.points.length === count)
      )
    }, 'Mesh colors and points must match its dimensions.')
  )

  return penMeshPaintSchema
}

function paintSchemas(mode: SchemaMode) {
  const { object, project } = mode
  const { colorPaintSchema, gradientPaintSchema, imagePaintSchema } = basicPaints(mode)
  const penMeshPaintSchema = meshPaint(mode)
  const penShaderPaintSchema = object({
    type: v.literal('shader'),
    ...paintBase,
    opacity: v.optional(numSchema),
    ...shaderFields
  })

  /** Any paint type this reader does not draw. */
  const otherPaintSchema = object({
    type: project
      ? v.pipe(
          strSchema,
          v.check(
            (type) => !['color', 'gradient', 'image', 'mesh_gradient', 'shader'].includes(type)
          )
        )
      : strSchema,
    ...paintBase
  })

  const paintSchema = v.union([
    strSchema,
    colorPaintSchema,
    gradientPaintSchema,
    imagePaintSchema,
    penMeshPaintSchema,
    penShaderPaintSchema,
    otherPaintSchema
  ])
  const paintsSchema = v.union([paintSchema, v.array(paintSchema)])

  return {
    paintSchema,
    paintsSchema,
    gradientPaintSchema,
    imagePaintSchema,
    penMeshPaintSchema,
    penShaderPaintSchema
  }
}

function effectSchemas({ project, object, choice }: SchemaMode) {
  const effectFields = {
    enabled: v.optional(boolSchema),
    radius: v.optional(numSchema),
    shadowType: v.optional(choice(['inner', 'outer'])),
    offset: v.optional(object({ x: numSchema, y: numSchema })),
    blur: v.optional(numSchema),
    /** Written by older files; current pen.dev shadows have no spread. */
    spread: v.optional(numSchema),
    color: v.optional(strSchema),
    blendMode: v.optional(strSchema)
  }
  const penShaderEffectSchema = object({
    type: v.literal('shader'),
    ...effectFields,
    ...shaderFields
  })
  const effectSchema = v.union([
    penShaderEffectSchema,
    object({
      type: project
        ? v.pipe(
            strSchema,
            v.check((type) => type !== 'shader')
          )
        : strSchema,
      ...effectFields
    })
  ])

  return { penShaderEffectSchema, effectSchema }
}

export function appearanceSchemas(mode: SchemaMode) {
  const { object } = mode
  const paints = paintSchemas(mode)
  const { paintsSchema } = paints
  const sidesSchema = object({
    top: v.optional(numSchema),
    right: v.optional(numSchema),
    bottom: v.optional(numSchema),
    left: v.optional(numSchema)
  })

  /** The 2.8 stroke: one colour with its weight and placement in one object. */
  const legacyStrokeSchema = object({
    thickness: v.union([numSchema, sidesSchema]),
    fill: v.optional(paintsSchema),
    align: v.optional(strSchema),
    join: v.optional(strSchema),
    cap: v.optional(strSchema)
  })

  return { ...paints, ...effectSchemas(mode), sidesSchema, legacyStrokeSchema }
}
