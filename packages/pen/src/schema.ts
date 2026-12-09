import { pick } from 'es-toolkit/object'
import stripJSONComments from 'strip-json-comments'
import * as v from 'valibot'

import { MAX_MESH_DIMENSION } from '@open-pencil/scene-graph/constants'
import {
  canvasBrowserViewportSchema,
  isDocumentRelativeBrowserAddress
} from '@open-pencil/scene-graph/plugin-data'
import {
  MAX_FRAGMENT_SOURCE_LENGTH,
  MAX_FRAGMENT_ERROR_LENGTH,
  shaderUniformValueSchema
} from '@open-pencil/scene-graph/shaders'

/**
 * The supported `.pen` shapes through schema 2.26, plus the older forms still found in
 * files: the object `stroke` of 2.8 and `icon_font` nodes. Properties typed `…OrVariable` hold a
 * `$name` reference in place of the value. Legacy parsing retains unrecognized fields for inspection.
 */

export const PEN_PAGED_VERSION = '2.26'
export const PEN_SLIDE_METADATA_TYPE = 'brutal:slide-order'
export const PEN_BROWSER_SOURCE_METADATA_TYPE = 'brutal:browser-source'
export const PEN_BROWSER_TEXT_METADATA_TYPE = 'brutal:browser-text'

const browserSourceDimensionSchema = v.pipe(
  v.number(),
  v.finite(),
  v.minValue(1),
  v.maxValue(32768)
)
export const penBrowserSourceSchema = v.strictObject({
  url: v.pipe(
    v.string(),
    v.maxLength(8192),
    v.url(),
    v.check((value) => value.startsWith('file:///') || httpBrowserAddress(value))
  ),
  viewportWidth: browserSourceDimensionSchema,
  viewportHeight: browserSourceDimensionSchema,
  layout: v.literal('fixed')
})

export const penSlideMetadataSchema = v.strictObject({
  type: v.literal(PEN_SLIDE_METADATA_TYPE),
  order: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  browserSource: v.optional(penBrowserSourceSchema)
})
export const penBrowserSourceMetadataSchema = v.strictObject({
  type: v.literal(PEN_BROWSER_SOURCE_METADATA_TYPE),
  source: penBrowserSourceSchema
})
export const penBrowserTextMetadataSchema = v.strictObject({
  type: v.literal(PEN_BROWSER_TEXT_METADATA_TYPE),
  rendering: v.literal('paragraph'),
  noWrap: v.optional(v.literal(true))
})

function httpBrowserAddress(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      !!url.hostname &&
      url.hostname !== 'tauri.localhost' &&
      !url.username &&
      !url.password
    )
  } catch {
    return false
  }
}

const penBrowserAddressSchema = v.pipe(
  v.string(),
  v.maxLength(16384),
  v.check(
    (address) => httpBrowserAddress(address) || isDocumentRelativeBrowserAddress(address),
    'Use a full HTTP or HTTPS browser address without credentials or a document-relative HTML path.'
  )
)

const browserCoordinateSchema = v.pipe(v.number(), v.finite())
const browserSizeSchema = v.pipe(v.number(), v.finite(), v.gtValue(0))
export const penBrowserSchema = v.pipe(
  v.strictObject({
    type: v.literal('browser'),
    id: v.string(),
    name: v.optional(v.string()),
    title: v.optional(v.string()),
    x: v.optional(browserCoordinateSchema),
    y: v.optional(browserCoordinateSchema),
    width: browserSizeSchema,
    height: browserSizeSchema,
    ...canvasBrowserViewportSchema.entries,
    url: penBrowserAddressSchema
  }),
  v.forward(
    v.check(
      ({ name, title }) => name === undefined || title === undefined || name === title,
      'A Browser layer with different names and titles cannot be preserved.'
    ),
    ['title']
  )
)

const numSchema = v.union([v.number(), v.string()])
const boolSchema = v.union([v.boolean(), v.string()])
const strSchema = v.string()
export type NodeFields = v.InferOutput<
  v.ObjectSchema<ReturnType<typeof createPenSchemas>['nodeFields'], undefined>
>

/** Properties an instance sets on one of its component's descendants, or a node replacing it. */
export interface PenOverride extends NodeFields {
  type?: string
  id?: string
  children?: PenNode[]
  descendants?: Record<string, PenOverride>
  [key: string]: unknown
}

export interface PenNode extends PenOverride {
  type: string
  id: string
  metadata?: unknown
}

function projectNodeMetadata(node: PenNode): PenNode {
  if (
    (node.type === 'frame' &&
      (v.is(penSlideMetadataSchema, node.metadata) ||
        v.is(penBrowserSourceMetadataSchema, node.metadata))) ||
    (node.type === 'text' && v.is(penBrowserTextMetadataSchema, node.metadata))
  )
    return node
  const { metadata: _metadata, ...fields } = node
  return fields
}

// The ordinary parser retains vendor fields so compatibility diagnostics can identify
// them. The projection uses the very same schema and removes unrecognized properties.
function createPenSchemas(project: boolean) {
  function choice<const Options extends readonly string[]>(values: Options) {
    return project ? v.picklist(values) : strSchema
  }

  function object<const E extends v.ObjectEntries>(entries: E) {
    const shape = v.looseObject(entries)
    if (!project) return shape
    const keys = Object.keys(entries)
    return v.pipe(
      shape,
      v.transform((fields) => pick(fields, keys) as typeof fields)
    )
  }

  const sidesSchema = object({
    top: v.optional(numSchema),
    right: v.optional(numSchema),
    bottom: v.optional(numSchema),
    left: v.optional(numSchema)
  })

  const paintBase = {
    enabled: v.optional(boolSchema),
    blendMode: v.optional(strSchema)
  }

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

  const shaderFields = {
    url: v.pipe(v.string(), v.maxLength(16384)),
    uniforms: v.optional(v.record(v.string(), shaderUniformValueSchema)),
    /** Brutal source snapshot; Pen uses the ordinary URL beside it. */
    openPenSource: v.optional(v.pipe(v.string(), v.maxLength(MAX_FRAGMENT_SOURCE_LENGTH))),
    openPenShaderError: v.optional(
      v.pipe(v.string(), v.nonEmpty(), v.maxLength(MAX_FRAGMENT_ERROR_LENGTH))
    )
  }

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

  /** The 2.8 stroke: one colour with its weight and placement in one object. */
  const legacyStrokeSchema = object({
    thickness: v.union([numSchema, sidesSchema]),
    fill: v.optional(paintsSchema),
    align: v.optional(strSchema),
    join: v.optional(strSchema),
    cap: v.optional(strSchema)
  })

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

  const sizeSchema = numSchema
  const paddingSchema = v.union([
    numSchema,
    v.strictTuple([numSchema, numSchema]),
    v.strictTuple([numSchema, numSchema, numSchema, numSchema])
  ])
  const cornerRadiusSchema = v.union([numSchema, v.array(numSchema)])

  /** Every property a node, or an override of one, can carry. */
  const nodeFields = {
    name: v.optional(strSchema),
    context: v.optional(strSchema),
    x: v.optional(v.number()),
    y: v.optional(v.number()),
    width: v.optional(sizeSchema),
    height: v.optional(sizeSchema),
    reusable: v.optional(
      v.union([v.boolean(), v.record(strSchema, v.union([strSchema, v.array(strSchema)]))])
    ),
    theme: v.optional(v.record(strSchema, strSchema)),
    enabled: v.optional(boolSchema),
    opacity: v.optional(numSchema),
    flipX: v.optional(boolSchema),
    flipY: v.optional(boolSchema),
    layoutPosition: v.optional(choice(['auto', 'absolute'])),
    rotation: v.optional(numSchema),

    fill: v.optional(paintsSchema),
    stroke: v.optional(v.union([paintsSchema, legacyStrokeSchema])),
    strokeWidth: v.optional(v.union([numSchema, sidesSchema])),
    strokeLinecap: v.optional(choice(['butt', 'round', 'square'])),
    strokeLinejoin: v.optional(choice(['miter', 'round', 'bevel'])),
    strokeAlignment: v.optional(choice(['inner', 'center', 'outer'])),
    strokeDash: v.optional(v.array(v.pipe(v.number(), v.finite(), v.minValue(0)))),
    effect: v.optional(v.union([effectSchema, v.array(effectSchema)])),
    cornerRadius: v.optional(cornerRadiusSchema),

    layout: v.optional(choice(['none', 'horizontal', 'vertical'])),
    gap: v.optional(numSchema),
    layoutIncludeStroke: v.optional(v.boolean()),
    padding: v.optional(paddingSchema),
    justifyContent: v.optional(choice(['start', 'center', 'end', 'space_between', 'space_around'])),
    alignItems: v.optional(choice(['start', 'center', 'end'])),
    clip: v.optional(boolSchema),
    placeholder: v.optional(project ? v.literal(false) : v.boolean()),
    slot: v.optional(v.union([v.literal(false), v.array(strSchema)])),

    innerRadius: v.optional(numSchema),
    startAngle: v.optional(numSchema),
    sweepAngle: v.optional(numSchema),
    polygonCount: v.optional(numSchema),
    geometry: v.optional(strSchema),
    fillRule: v.optional(choice(['nonzero', 'evenodd'])),
    viewBox: v.optional(v.tuple([v.number(), v.number(), v.number(), v.number()])),

    content: v.optional(strSchema),
    brutalLegacyPromptModel: v.optional(strSchema),
    color: v.optional(strSchema),
    textGrowth: v.optional(choice(['auto', 'fixed-width', 'fixed-width-height'])),
    fontFamily: v.optional(strSchema),
    fontSize: v.optional(numSchema),
    fontWeight: v.optional(numSchema),
    fontStyle: v.optional(strSchema),
    letterSpacing: v.optional(numSchema),
    lineHeight: v.optional(numSchema),
    textAlign: v.optional(choice(['left', 'center', 'right', 'justify'])),
    textAlignVertical: v.optional(choice(['top', 'middle', 'bottom'])),
    underline: v.optional(boolSchema),
    strikethrough: v.optional(boolSchema),
    href: v.optional(strSchema),

    library: v.optional(strSchema),
    icon: v.optional(strSchema),
    weight: v.optional(numSchema),
    iconFontName: v.optional(strSchema),
    iconFontFamily: v.optional(strSchema),

    scriptUri: v.optional(v.string()),
    inputs: v.optional(
      v.record(v.string(), v.union([v.string(), v.pipe(v.number(), v.finite()), v.boolean()]))
    ),
    ref: v.optional(strSchema)
  }

  const overrideSchema: v.GenericSchema<unknown, PenOverride> = object({
    ...nodeFields,
    type: v.optional(strSchema),
    id: v.optional(strSchema),
    children: v.optional(v.array(v.lazy(() => nodeSchema))),
    descendants: v.optional(
      v.record(
        strSchema,
        v.lazy(() => overrideSchema)
      )
    )
  })

  const nodeShape: v.GenericSchema<unknown, PenNode> = object({
    ...nodeFields,
    metadata: v.optional(v.unknown()),
    type: strSchema,
    id: strSchema,
    children: v.optional(v.array(v.lazy(() => nodeSchema))),
    descendants: v.optional(v.record(strSchema, overrideSchema))
  })

  const nodeSchema: v.GenericSchema<unknown, PenNode> = project
    ? v.pipe(nodeShape, v.transform(projectNodeMetadata))
    : nodeShape

  const variableScalarSchema = v.union([v.string(), v.number(), v.boolean()])

  const variableSchema = object({
    type: choice(['boolean', 'color', 'string', 'number']),
    value: v.union([
      variableScalarSchema,
      v.array(
        object({
          value: variableScalarSchema,
          theme: v.optional(v.record(strSchema, strSchema))
        })
      )
    ])
  })

  const penDocumentSchema = object({
    fileToken: v.optional(strSchema),
    fonts: v.optional(v.unknown()),
    version: v.optional(strSchema),
    themes: v.optional(v.record(strSchema, v.array(strSchema))),
    imports: v.optional(v.record(strSchema, strSchema)),
    variables: v.optional(v.record(strSchema, variableSchema)),
    children: v.array(nodeSchema)
  })

  return {
    nodeFields,
    penNodeSchema: nodeSchema,
    penDocumentSchema,
    penMeshPaintSchema,
    penShaderPaintSchema,
    penShaderEffectSchema,
    variableSchema,
    variableScalarSchema,
    paintSchema,
    paintsSchema,
    gradientPaintSchema,
    imagePaintSchema,
    legacyStrokeSchema,
    effectSchema,
    sidesSchema
  }
}

const legacy = createPenSchemas(false)
export const {
  penDocumentSchema,
  penNodeSchema,
  penMeshPaintSchema,
  penShaderPaintSchema,
  penShaderEffectSchema
} = legacy
export const penVariablesSchema = v.record(strSchema, legacy.variableSchema)
export const currentPenProjectionSchema = createPenSchemas(true).penDocumentSchema

export type PenDocument = v.InferOutput<typeof penDocumentSchema>
export type PenVariable = v.InferOutput<(typeof legacy)['variableSchema']>
export type PenVariableScalar = v.InferOutput<(typeof legacy)['variableScalarSchema']>
export type PenPaint = v.InferOutput<(typeof legacy)['paintSchema']>
export type PenPaints = v.InferOutput<(typeof legacy)['paintsSchema']>
export type PenGradientPaint = v.InferOutput<(typeof legacy)['gradientPaintSchema']>
export type PenMeshPaint = v.InferOutput<typeof penMeshPaintSchema>
export type PenImagePaint = v.InferOutput<(typeof legacy)['imagePaintSchema']>
export type PenShaderPaint = v.InferOutput<typeof penShaderPaintSchema>
export type PenLegacyStroke = v.InferOutput<(typeof legacy)['legacyStrokeSchema']>
export type PenEffect = v.InferOutput<(typeof legacy)['effectSchema']>
export type PenSides = v.InferOutput<(typeof legacy)['sidesSchema']>
export type PenNumber = v.InferOutput<typeof numSchema>

const plainSourceSchema = v.pipe(v.string(), v.parseJson())

// .pen files can include comments. Keep whitespace so comment removal cannot join tokens.
const commentedSourceSchema = v.pipe(
  v.string(),
  v.transform((source) =>
    // The library only terminates line comments on LF/CRLF. Raw CR is illegal inside JSON
    // strings, so normalizing a lone CR preserves valid string values and strict rejection.
    stripJSONComments(source.replace(/\r(?!\n)/g, '\n'), {
      whitespace: true,
      trailingCommas: false
    })
  ),
  v.parseJson()
)

export const penFileSchema = v.pipe(
  v.union([plainSourceSchema, commentedSourceSchema]),
  penDocumentSchema
)
