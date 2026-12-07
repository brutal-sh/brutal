import { fromUint8Array, isValid, toUint8Array } from 'js-base64'

const MAP_TAG = 'openpencil/map'
const OBJECT_TAG = 'openpencil/object'
const UNDEFINED_TAG = 'openpencil/undefined'
const NUMBER_TAG = 'openpencil/number'

export function encodeSceneValue(value: unknown, preserveUndefined = false): unknown {
  if (preserveUndefined) {
    if (value === undefined) return { $openPencilType: UNDEFINED_TAG }
    if (typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0)))
      return { $openPencilType: NUMBER_TAG, value: Object.is(value, -0) ? '-0' : String(value) }
  }
  if (value instanceof Map) {
    return {
      $openPencilType: MAP_TAG,
      entries: [...value].map(([key, entry]) => [
        encodeSceneValue(key, preserveUndefined),
        encodeSceneValue(entry, preserveUndefined)
      ])
    }
  }
  if (value instanceof Uint8Array) return { $bytes: fromUint8Array(value) }
  if (Array.isArray(value)) return value.map((entry) => encodeSceneValue(entry, preserveUndefined))
  if (value && typeof value === 'object') {
    const prototype: unknown = Object.getPrototypeOf(value)
    if (preserveUndefined && prototype !== Object.prototype && prototype !== null)
      throw new Error('Unsupported value in the Brutal scene archive.')
    const encoded = Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, encodeSceneValue(entry, preserveUndefined)])
    )
    // An object that already looks like a tag is wrapped, so decoding cannot mistake it for one.
    return '$openPencilType' in value || '$bytes' in value
      ? { $openPencilType: OBJECT_TAG, value: encoded }
      : encoded
  }
  return value
}

function decodeObject(value: object, strict: boolean): Record<string, unknown> {
  // Define own properties even for keys such as "__proto__" in archived user data.
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, decodeSceneValue(entry, strict)])
  )
}

function decodeMap(entries: unknown[], strict: boolean): Map<unknown, unknown> {
  const result = new Map<unknown, unknown>()
  for (const entry of entries) {
    if (Array.isArray(entry) && entry.length === 2) {
      const key = decodeSceneValue(entry[0], strict)
      if (strict && result.has(key)) throw new Error('Repeated key in the Brutal scene archive.')
      result.set(key, decodeSceneValue(entry[1], strict))
    } else if (strict) throw new Error('Invalid map in the Brutal scene archive.')
  }
  return result
}

function decodeTaggedNumber(value: unknown): number {
  switch (value) {
    case 'NaN':
      return Number.NaN
    case 'Infinity':
      return Infinity
    case '-Infinity':
      return -Infinity
    case '-0':
      return -0
    default:
      throw new Error('Invalid number in the Brutal scene archive.')
  }
}

function decodeTaggedObject(
  value: object & { $openPencilType: unknown },
  strict: boolean
): unknown {
  const tag = value.$openPencilType
  if (strict && tag === UNDEFINED_TAG) return undefined
  if (strict && tag === NUMBER_TAG && 'value' in value) return decodeTaggedNumber(value.value)
  if (
    tag === OBJECT_TAG &&
    'value' in value &&
    value.value &&
    typeof value.value === 'object' &&
    !Array.isArray(value.value)
  )
    return decodeObject(value.value, strict)
  if (tag === MAP_TAG && 'entries' in value && Array.isArray(value.entries))
    return decodeMap(value.entries, strict)
  if (strict) throw new Error('Invalid value tag in the Brutal scene archive.')
  return decodeObject(value, strict)
}

/** Reverses tagged scene values. A format reader validates the resulting graph separately. */
export function decodeSceneValue(value: unknown, strict = false): unknown {
  if (Array.isArray(value)) return value.map((entry) => decodeSceneValue(entry, strict))
  if (!value || typeof value !== 'object') return value
  if ('$openPencilType' in value) return decodeTaggedObject(value, strict)
  if ('$bytes' in value) {
    if (typeof value.$bytes === 'string' && isValid(value.$bytes)) return toUint8Array(value.$bytes)
    if (strict) throw new Error('Invalid binary data in the Brutal scene archive.')
  }
  return decodeObject(value, strict)
}
