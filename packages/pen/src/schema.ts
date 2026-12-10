import stripJSONComments from 'strip-json-comments'
import * as v from 'valibot'

import {
  canvasBrowserViewportSchema,
  isDocumentRelativeBrowserAddress
} from '@open-pencil/scene-graph/plugin-data'

import {
  schemaMode,
  type SchemaMode,
  strSchema,
  numSchema,
  nodeProperties,
  geometryFields,
  contentFields
} from './fields/schema'
import { appearanceSchemas } from './paints/schema'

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

// Imported data-* keys live alongside the identifying fields in Pen's DOM metadata.
export const penDOMMetadataSchema = v.pipe(
  v.objectWithRest(
    {
      type: v.literal('dom-import'),
      sourceUrl: penBrowserSourceSchema.entries.url,
      tag: v.pipe(v.string(), v.nonEmpty(), v.maxLength(32))
    },
    v.pipe(v.string(), v.maxLength(2048))
  ),
  v.maxEntries(37)
)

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

export type NodeFields = v.InferOutput<
  v.ObjectSchema<ReturnType<typeof createNodeFields>, undefined>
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
    (['frame', 'rectangle', 'text'].includes(node.type) &&
      v.is(penDOMMetadataSchema, node.metadata)) ||
    (node.type === 'frame' &&
      (v.is(penSlideMetadataSchema, node.metadata) ||
        v.is(penBrowserSourceMetadataSchema, node.metadata))) ||
    (node.type === 'text' && v.is(penBrowserTextMetadataSchema, node.metadata))
  )
    return node
  const { metadata: _metadata, ...fields } = node
  return fields
}

/** Every property a node, or an override of one, can carry. */
function createNodeFields(mode: SchemaMode, appearance: ReturnType<typeof appearanceSchemas>) {
  const { choice } = mode
  const { paintsSchema, legacyStrokeSchema, sidesSchema, effectSchema } = appearance
  const cornerRadiusSchema = v.union([numSchema, v.array(numSchema)])

  return {
    ...nodeProperties(mode),

    fill: v.optional(paintsSchema),
    stroke: v.optional(v.union([paintsSchema, legacyStrokeSchema])),
    strokeWidth: v.optional(v.union([numSchema, sidesSchema])),
    strokeLinecap: v.optional(choice(['butt', 'round', 'square'])),
    strokeLinejoin: v.optional(choice(['miter', 'round', 'bevel'])),
    strokeAlignment: v.optional(choice(['inner', 'center', 'outer'])),
    strokeDash: v.optional(v.array(v.pipe(v.number(), v.finite(), v.minValue(0)))),
    effect: v.optional(v.union([effectSchema, v.array(effectSchema)])),
    cornerRadius: v.optional(cornerRadiusSchema),

    ...geometryFields(mode),
    ...contentFields(mode)
  }
}

function recursiveNodes(
  { project, object }: SchemaMode,
  nodeFields: ReturnType<typeof createNodeFields>
) {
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

  return nodeSchema
}

function createPenSchemas(project: boolean) {
  const mode = schemaMode(project)
  const { choice, object } = mode
  const appearance = appearanceSchemas(mode)
  const nodeFields = createNodeFields(mode, appearance)
  const nodeSchema = recursiveNodes(mode, nodeFields)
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
    penNodeSchema: nodeSchema,
    penDocumentSchema,
    variableSchema,
    variableScalarSchema,
    ...appearance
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
