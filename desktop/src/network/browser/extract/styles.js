const imageStateKey = '__openPenImportImages'
const rasterRegistryKey = '__openPenImportRasterRegions'
const transparentBackground = 'rgba(0, 0, 0, 0)'
const properties = [
  'background-color', 'border-top-color', 'border-right-color', 'border-bottom-color',
  'border-left-color', 'border-top-width', 'border-right-width', 'border-bottom-width',
  'border-left-width', 'border-top-style', 'border-right-style', 'border-bottom-style',
  'border-left-style', 'border-top-left-radius', 'border-top-right-radius',
  'border-bottom-left-radius', 'border-bottom-right-radius', 'box-shadow', 'opacity',
  'overflow', 'color', 'font-family', 'font-size', 'font-weight', 'font-style',
  'line-height', 'letter-spacing', 'text-decoration-line', 'text-shadow',
  'text-align', 'text-transform', 'white-space', 'content-visibility'
]
const sides = ['top', 'right', 'bottom', 'left']
const corners = ['top-left', 'top-right', 'bottom-right', 'bottom-left']
const unsupportedEffects = ['filter', 'backdrop-filter', 'clip-path', 'mask-image',
  '-webkit-mask-image', 'background-image', 'border-image-source', 'perspective']
const unsupported = new Set(['canvas', 'audio', 'object', 'embed',
  'input', 'textarea', 'select', 'math'])
const ignored = new Set(['script', 'style', 'link', 'meta', 'head', 'template', 'noscript'])

const issue = (ctx, path, message) => {
  if (ctx.diagnostics.length < 100) ctx.diagnostics.push({ path, message })
}
const boxOf = (ctx, rect) => ({ x: rect.x + ctx.frameOffset.x + scrollX - ctx.origin.x,
  y: rect.y + ctx.frameOffset.y + scrollY - ctx.origin.y,
  width: rect.width, height: rect.height })
const styleFor = (element, pseudo) => element.ownerDocument.defaultView.getComputedStyle(element, pseudo)
const styleOf = (style) => Object.fromEntries(properties.map((key) => [key, style.getPropertyValue(key)]))
// Read only the opted-in element's identifiers, never its form value or surrounding HTML.
function importAttributes(node, tag) {
  const attributes = Object.create(null)
  for (const key of Object.keys(node.dataset ?? {})) {
    if (!/^[a-zA-Z][\w.-]{0,63}$/.test(key) ||
      /password|secret|credential|token|apiKey|authorization|cookie|session/i.test(key) ||
      ['constructor', 'prototype', 'type', 'tag', 'sourceUrl', 'href', 'htmlId', 'pencilPickId'].includes(key)) continue
    const value = node.dataset[key]
    if (value.length <= 2048) attributes[key] = value
    if (Object.keys(attributes).length >= 32) break
  }
  const id = node.getAttribute('id')
  if (id && id.length <= 2048) attributes.htmlId = id
  const href = tag === 'a' && node.getAttribute('href')
  if (href && href.length <= 2048) {
    try {
      const url = new URL(href, node.baseURI)
      const [path] = href.split(/[?#]/, 1)
      if (path && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password)
        attributes.href = path
    } catch { /* Invalid links are not import metadata. */ }
  }
  return Object.keys(attributes).length ? attributes : null
}

function bodyCanvasColor(rootStyle, body, bodyStyle) {
  const root = body.ownerDocument.documentElement
  if (root.localName !== 'html' || root.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
    body.localName !== 'body' || body.parentElement !== root ||
    rootStyle.backgroundColor !== transparentBackground || rootStyle.backgroundImage !== 'none' ||
    bodyStyle.backgroundColor === transparentBackground || bodyStyle.backgroundImage !== 'none')
    return null
  // Containment keeps the body's background on its own box.
  if ([rootStyle, bodyStyle].some((style) => style.display === 'none' ||
    style.contain !== 'none' ||
    !['', 'visible'].includes(style.getPropertyValue('content-visibility')) ||
    /(?:^|\s)(?:inline-)?size(?:\s|$)/.test(style.getPropertyValue('container-type'))))
    return null
  return bodyStyle.backgroundColor
}

function macStandardFamily(ctx, locale) {
  if (ctx.standardFamilies.has(locale)) return ctx.standardFamilies.get(locale)
  let family = 'Times'
  try {
    const language = new Intl.Locale(locale)
    const script = language.script
    if (script === 'Jpan' || script === 'Hrkt' || (!script && language.language === 'ja'))
      family = 'Hiragino Mincho ProN'
    if (script === 'Kore' || script === 'Hang' || (!script && language.language === 'ko'))
      family = 'AppleMyungjo'
    if (script === 'Hant' || script === 'Hans' || (!script && language.language === 'zh'))
      family = language.maximize().script === 'Hant' ? 'Songti TC' : 'Songti SC'
  } catch {
    // WebKit reports "auto" when the element inherits the common default.
  }
  ctx.standardFamilies.set(locale, family)
  return family
}

function textStyleOf(ctx, style) {
  const measured = styleOf(style)
  const features = style.getPropertyValue('font-feature-settings')
  if (features && features !== 'normal') measured['font-feature-settings'] = features
  if (ctx.macOS) {
    // The internal default uses the CSS locale. WebKit's default sans-serif family is Helvetica.
    if (measured['font-family'] === '-webkit-standard')
      measured['font-family'] = macStandardFamily(ctx, style.getPropertyValue('-webkit-locale'))
    else if (measured['font-family'] === 'sans-serif') measured['font-family'] = 'Helvetica'
  }
  return measured
}

function add(ctx, node) {
  if (ctx.nodes.length >= 5000) throw new Error('This page exceeds the 5000-node import limit.')
  ctx.nodes.push(node)
  ctx.nodesById.set(node.id, node)
}
