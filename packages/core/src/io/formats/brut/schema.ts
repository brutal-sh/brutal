import * as v from 'valibot'

import {
  serializedCollectionSchema,
  serializedNodeSchema,
  serializedVariableSchema
} from '#core/kiwi/fig/parse/schema'
import type { SerializedSceneGraph } from '#core/kiwi/fig/parse/transfer'
import { decodeSceneValue } from '#core/scene-value'

const bytesSchema = v.instance(Uint8Array)
const idSchema = v.pipe(v.string(), v.nonEmpty())
const overrideFieldsSchema = v.map(v.string(), v.unknown())
const persistedNodeSchema = v.pipe(
  serializedNodeSchema,
  v.check((node) =>
    v.is(
      v.looseObject({
        name: v.string(),
        x: v.pipe(v.number(), v.finite()),
        y: v.pipe(v.number(), v.finite()),
        width: v.pipe(v.number(), v.finite()),
        height: v.pipe(v.number(), v.finite()),
        source: v.looseObject({ fig: v.looseObject({ rawNodeFields: v.object({}) }) }),
        pluginData: v.array(v.object({ pluginId: v.string(), key: v.string(), value: v.string() })),
        fills: v.array(v.unknown()),
        strokes: v.array(v.unknown()),
        effects: v.array(v.unknown()),
        instanceOverrides: v.object({
          self: overrideFieldsSchema,
          // eslint-disable-next-line unicorn/no-array-method-this-argument -- Valibot Map schema
          descendants: v.map(idSchema, overrideFieldsSchema)
        })
      }),
      node
    )
  )
)
const enabledLibrarySchema = v.object({
  libraryId: idSchema,
  revisionId: idSchema,
  enabled: v.boolean()
})
const graphSchema = v.strictObject({
  rootId: idSchema,
  nodes: v.array(v.tuple([idSchema, persistedNodeSchema])),
  images: v.array(v.tuple([idSchema, bytesSchema])),
  variables: v.array(v.tuple([idSchema, serializedVariableSchema])),
  variableCollections: v.array(v.tuple([idSchema, serializedCollectionSchema])),
  activeMode: v.array(v.tuple([idSchema, idSchema])),
  documentColorSpace: v.picklist(['srgb', 'display-p3']),
  instanceIndex: v.array(v.tuple([idSchema, v.array(idSchema)])),
  figKiwiVersion: v.nullable(v.pipe(v.number(), v.safeInteger(), v.minValue(0))),
  figSchemaDeflated: v.nullable(bytesSchema),
  enabledLibraries: v.optional(v.array(v.tuple([idSchema, enabledLibrarySchema])))
}) satisfies v.GenericSchema<unknown, SerializedSceneGraph>

export const nativeSceneVersion = 2
export const nativeSceneEnvelopeSchema = v.strictObject({
  format: v.literal('brutal'),
  version: v.literal(nativeSceneVersion),
  scene: v.pipe(
    v.unknown(),
    v.transform((value) => decodeSceneValue(value, true)),
    graphSchema
  )
})
