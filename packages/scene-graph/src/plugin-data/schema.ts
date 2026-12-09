import * as v from 'valibot'

const scrollOffsetSchema = v.pipe(v.number(), v.finite())

export const canvasBrowserViewportSchema = v.strictObject({
  scrollX: v.optional(scrollOffsetSchema),
  scrollY: v.optional(scrollOffsetSchema),
  zoom: v.optional(v.pipe(v.number(), v.finite(), v.gtValue(0))),
  deviceId: v.optional(v.pipe(v.string(), v.nonEmpty()))
})
