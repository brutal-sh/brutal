import type { SceneNode } from '@open-pencil/scene-graph'
import {
  parseCSSColor,
  parseCSSFontFamily,
  parseCSSLetterSpacing,
  parseCSSLineHeight,
  parseCSSNumber
} from '@open-pencil/scene-graph/css'

import type { DesignElement, DesignStyleDeclaration } from '../types'
import { colorToFillFromCSS, mergedStyle, pickStyle } from './css-values'

/** The character styles a text layer and its runs take from CSS. */
export type CSSCharacterStyle = Pick<
  SceneNode,
  | 'fontFamily'
  | 'fontFeatures'
  | 'fontSize'
  | 'fontWeight'
  | 'italic'
  | 'letterSpacing'
  | 'lineHeight'
  | 'fills'
  | 'textDecoration'
  | 'textDecorationStyle'
  | 'textDecorationThickness'
  | 'textDecorationFills'
  | 'textDecorationSkipInk'
  | 'textUnderlineOffset'
  | 'textCase'
>

/**
 * What characters take from the elements around them: the properties CSS inherits, and the
 * decoration, which CSS draws through descendants.
 */
const CHARACTER_PROPERTIES = [
  'color',
  'font-family',
  'font-feature-settings',
  'font-size',
  'font-style',
  'font-weight',
  'letter-spacing',
  'line-height',
  'white-space',
  'text-transform',
  'text-decoration-line',
  'text-decoration-style',
  'text-decoration-color',
  'text-decoration-thickness',
  'text-underline-offset',
  'text-decoration-skip-ink'
]

/** What browsers' default stylesheet gives inline formatting elements that CSS does not set. */
const FORMATTING_DEFAULTS: Record<string, DesignStyleDeclaration> = {
  b: { 'font-weight': '700' },
  strong: { 'font-weight': '700' },
  i: { 'font-style': 'italic' },
  em: { 'font-style': 'italic' },
  u: { 'text-decoration-line': 'underline' },
  ins: { 'text-decoration-line': 'underline' },
  s: { 'text-decoration-line': 'line-through' },
  del: { 'text-decoration-line': 'line-through' }
}

/** Lengths CSS gives as a number of pixels, or `null` for keywords such as `auto`. */
export function pixels(value: string | undefined): number | null {
  const trimmed = value?.trim()
  if (!trimmed || !/^-?[\d.]+(px)?$/.test(trimmed)) return null
  return parseCSSNumber(trimmed)
}

function decorationLine(value: string | undefined): SceneNode['textDecoration'] {
  if (value?.includes('underline')) return 'UNDERLINE'
  if (value?.includes('line-through')) return 'STRIKETHROUGH'
  return 'NONE'
}

function decorationStyle(value: string | undefined): SceneNode['textDecorationStyle'] {
  const style = value?.trim().toLowerCase()
  if (style === 'dotted') return 'DOTTED'
  if (style === 'wavy') return 'WAVY'
  return 'SOLID'
}

function textCaseFromCSS(value: string | undefined): SceneNode['textCase'] {
  if (value === 'uppercase') return 'UPPER'
  if (value === 'lowercase') return 'LOWER'
  if (value === 'capitalize') return 'TITLE'
  return 'ORIGINAL'
}

/** The scene stores boolean OpenType toggles. A later setting for the same tag wins. */
function fontFeaturesFromCSS(value: string | undefined, inherited: SceneNode['fontFeatures']) {
  if (!value) return inherited
  if (value.trim().toLowerCase() === 'normal') return []
  const toggles = new Map<string, boolean>()
  for (const setting of value.split(',')) {
    const match = /^(["'])([a-z0-9]{4})\1(?:\s+(on|off|0|1))?$/i.exec(setting.trim())
    if (!match) continue
    const flag = match[3]?.toLowerCase()
    toggles.set(match[2].toUpperCase(), flag !== 'off' && flag !== '0')
  }
  return toggles.size ? Array.from(toggles, ([tag, enabled]) => ({ tag, enabled })) : inherited
}

/** The character style of CSS declarations, over `base` for what they leave out. */
export function characterStyleFromCSS(
  style: DesignStyleDeclaration,
  base: CSSCharacterStyle
): CSSCharacterStyle {
  const fills = colorToFillFromCSS(pickStyle(style, 'color'))
  const family = parseCSSFontFamily(pickStyle(style, 'font-family'))
  const decorationColor = pickStyle(style, 'text-decoration-color')
  const decorationFills = parseCSSColor(decorationColor) ? colorToFillFromCSS(decorationColor) : []
  const line = pickStyle(style, 'text-decoration-line')
  const fontStyle = pickStyle(style, 'font-style')
  const lineHeight = pickStyle(style, 'line-height')
  // `normal` is automatic, a null; a value CSS writes some other way keeps the base.
  const parsedLineHeight = parseCSSLineHeight(lineHeight)
  const textTransform = pickStyle(style, 'text-transform')
  return {
    fontFamily: family || base.fontFamily,
    fontFeatures: fontFeaturesFromCSS(pickStyle(style, 'font-feature-settings'), base.fontFeatures),
    fontSize: parseCSSNumber(pickStyle(style, 'font-size')) ?? base.fontSize,
    fontWeight: parseCSSNumber(pickStyle(style, 'font-weight')) ?? base.fontWeight,
    italic: fontStyle === undefined ? base.italic : fontStyle === 'italic',
    letterSpacing: parseCSSLetterSpacing(pickStyle(style, 'letter-spacing')) ?? base.letterSpacing,
    lineHeight: parsedLineHeight === undefined ? base.lineHeight : parsedLineHeight,
    fills: fills.length > 0 ? fills : base.fills,
    textDecoration: line === undefined ? base.textDecoration : decorationLine(line),
    textDecorationStyle:
      pickStyle(style, 'text-decoration-style') === undefined
        ? base.textDecorationStyle
        : decorationStyle(pickStyle(style, 'text-decoration-style')),
    textDecorationFills: decorationColor === undefined ? base.textDecorationFills : decorationFills,
    textDecorationThickness:
      pickStyle(style, 'text-decoration-thickness') === undefined
        ? base.textDecorationThickness
        : pixels(pickStyle(style, 'text-decoration-thickness')),
    textUnderlineOffset:
      pickStyle(style, 'text-underline-offset') === undefined
        ? base.textUnderlineOffset
        : pixels(pickStyle(style, 'text-underline-offset')),
    textDecorationSkipInk:
      pickStyle(style, 'text-decoration-skip-ink') === undefined
        ? base.textDecorationSkipInk
        : pickStyle(style, 'text-decoration-skip-ink') !== 'none',
    textCase: textTransform === undefined ? base.textCase : textCaseFromCSS(textTransform)
  }
}

/** What the characters inside `element` take from it and the elements around it. */
export function characterDeclarations(
  element: DesignElement,
  around: DesignStyleDeclaration
): DesignStyleDeclaration {
  const own = { ...FORMATTING_DEFAULTS[element.tagName.toLowerCase()], ...mergedStyle(element) }
  const inherited: DesignStyleDeclaration = {}
  for (const property of CHARACTER_PROPERTIES) {
    const value = pickStyle(own, property) ?? pickStyle(around, property)
    if (value !== undefined) inherited[property] = value
  }
  return inherited
}
