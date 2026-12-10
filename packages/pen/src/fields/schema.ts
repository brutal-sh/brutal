import { pick } from 'es-toolkit/object'
import * as v from 'valibot'

export const numSchema = v.union([v.number(), v.string()])
export const boolSchema = v.union([v.boolean(), v.string()])
export const strSchema = v.string()

// The ordinary parser retains vendor fields so compatibility diagnostics can identify
// them. The projection uses the very same schema and removes unrecognized properties.
export function schemaMode(project: boolean) {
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

  return { choice, object, project }
}

export type SchemaMode = ReturnType<typeof schemaMode>

export function nodeProperties({ choice }: SchemaMode) {
  return {
    name: v.optional(strSchema),
    context: v.optional(strSchema),
    x: v.optional(v.number()),
    y: v.optional(v.number()),
    width: v.optional(numSchema),
    height: v.optional(numSchema),
    reusable: v.optional(
      v.union([v.boolean(), v.record(strSchema, v.union([strSchema, v.array(strSchema)]))])
    ),
    theme: v.optional(v.record(strSchema, strSchema)),
    enabled: v.optional(boolSchema),
    opacity: v.optional(numSchema),
    flipX: v.optional(boolSchema),
    flipY: v.optional(boolSchema),
    layoutPosition: v.optional(choice(['auto', 'absolute'])),
    rotation: v.optional(numSchema)
  }
}

export function geometryFields({ choice, project }: SchemaMode) {
  const paddingSchema = v.union([
    numSchema,
    v.strictTuple([numSchema, numSchema]),
    v.strictTuple([numSchema, numSchema, numSchema, numSchema])
  ])
  return {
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
    viewBox: v.optional(v.tuple([v.number(), v.number(), v.number(), v.number()]))
  }
}

export function contentFields({ choice }: SchemaMode) {
  return {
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
}
