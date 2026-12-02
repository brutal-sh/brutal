// This declaration is embedded with the fixed browser extraction script.
function identifyImportRasterOwner(owner, isFixtureOwner) {
  const doc = owner?.ownerDocument
  if (owner?.localName !== 'figure' || !owner.isConnected || !doc?.defaultView) return null
  const url = new URL(doc.URL)
  const homepage = url.origin === 'https://brutal.sh' && url.pathname === '/' &&
    owner.matches('main > section#compare > .comparison-grid > figure.compare-figure')
  if (!homepage && !isFixtureOwner?.(owner)) return null

  const view = doc.defaultView
  const styleOf = (element, pseudo) => view.getComputedStyle(element, pseudo)
  const noValue = (value) => !value || value === 'none'
  const neutralPaint = (style, allowedTransforms = []) =>
    style.visibility === 'visible' && Number(style.opacity) === 1 &&
    style.mixBlendMode === 'normal' && style.contentVisibility !== 'hidden' &&
    style.outlineStyle === 'none' &&
    ['transform', 'translate', 'rotate', 'scale', 'filter', 'backdrop-filter', 'mask-image',
      '-webkit-mask-image', 'perspective', 'background-image', 'border-image-source',
      'box-shadow', 'text-shadow'].every((key) =>
      allowedTransforms.includes(key) || noValue(style.getPropertyValue(key)))
  const noPseudoPaint = (element, pseudo) => {
    const style = styleOf(element, pseudo)
    return !style.content || ['none', 'normal'].includes(style.content) ||
      style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0
  }
  const plainChildren = (element, tags, text = false) =>
    element.children.length === tags.length &&
    tags.every((tag, index) => element.children[index].localName === tag) &&
    Array.from(element.childNodes).every((node) =>
      node.nodeType === 1 || node.nodeType === 8 || (node.nodeType === 3 && (text || !node.textContent.trim())))
  const epsilon = 1 / 32
  const close = (actual, expected) => Math.abs(actual - expected) <= epsilon
  const bounded = (rect) => rect.width > epsilon && rect.height > epsilon &&
    [rect.left, rect.top, rect.right, rect.bottom].every(Number.isFinite)
  const inside = (rect, outer) => bounded(rect) && rect.left >= outer.left - epsilon &&
    rect.right <= outer.right + epsilon && rect.top >= outer.top - epsilon &&
    rect.bottom <= outer.bottom + epsilon
  const matchesBox = (a, b) => bounded(a) && ['left', 'right', 'top', 'bottom'].every((edge) => close(a[edge], b[edge]))
  if (!plainChildren(owner, ['div', 'div', 'figcaption'])) return null
  const [art, control, caption] = owner.children
  if (!plainChildren(art, ['img', 'img']) || !plainChildren(control, ['label', 'input']) ||
    !plainChildren(caption, [], true) || !caption.textContent.trim()) return null
  const [reveal, base] = art.children
  const [label, range] = control.children
  if (!plainChildren(label, [], true) || !label.textContent.trim() ||
    range.type !== 'range' || range.min !== '0' || range.max !== '100' ||
    range.disabled || !range.labels || range.labels.length !== 1 || range.labels[0] !== label ||
    (doc.hasFocus() && range.matches(':focus-visible'))) return null

  const artStyle = styleOf(art)
  const artworkTranslation = artStyle.getPropertyValue('translate')
  // The page entrance can shift the clipped artwork onto its control. The figure
  // captures their composed paint together when every box remains inside it.
  if (!['', 'none', '0px', '0px 24px'].includes(artworkTranslation)) return null
  const artworkOffset = artworkTranslation === '0px 24px' ? 24 : 0
  const box = owner.getBoundingClientRect()
  const artBox = art.getBoundingClientRect()
  const controlBox = control.getBoundingClientRect()
  const captionBox = caption.getBoundingClientRect()
  if (!bounded(box) || !inside(artBox, box) || !inside(controlBox, box) || !inside(captionBox, box) ||
    !inside(label.getBoundingClientRect(), controlBox) || !inside(range.getBoundingClientRect(), controlBox) ||
    artBox.bottom - artworkOffset > controlBox.top + epsilon || controlBox.bottom > captionBox.top + epsilon ||
    !matchesBox(reveal.getBoundingClientRect(), artBox) || !matchesBox(base.getBoundingClientRect(), artBox)) return null

  for (const element of [owner, art, control, caption, reveal, base, label, range]) {
    const style = styleOf(element)
    if (element.shadowRoot || element.getClientRects().length !== 1 ||
      !neutralPaint(style, element === art ? ['translate'] : []) ||
      (element !== reveal && !noValue(style.clipPath)) ||
      (element !== art && (!noPseudoPaint(element, '::before') || !noPseudoPaint(element, '::after')))) return null
  }
  for (const textElement of [label, caption]) {
    const textRange = doc.createRange()
    textRange.selectNodeContents(textElement)
    const fragments = Array.from(textRange.getClientRects()).filter(bounded)
    if (!fragments.length || fragments.some((fragment) => !inside(fragment, box))) return null
  }
  for (let ancestor = owner.parentElement; ancestor; ancestor = ancestor.parentElement) {
    const style = styleOf(ancestor)
    if (!neutralPaint(style) || !noValue(style.clipPath) ||
      style.overflowX !== 'visible' || style.overflowY !== 'visible' ||
      !noPseudoPaint(ancestor, '::before') || !noPseudoPaint(ancestor, '::after')) return null
  }

  const rangeStyle = styleOf(range)
  if (styleOf(owner).display !== 'block' || artStyle.display !== 'grid' || artStyle.position !== 'relative' ||
    !['clip', 'hidden'].includes(artStyle.overflowX) || artStyle.overflowX !== artStyle.overflowY ||
    !['grid', 'flex'].includes(styleOf(control).display) || rangeStyle.appearance !== 'auto' ||
    !reveal.complete || !base.complete || !reveal.naturalWidth || !reveal.naturalHeight ||
    reveal.naturalWidth !== base.naturalWidth || reveal.naturalHeight !== base.naturalHeight ||
    !reveal.currentSrc || !base.currentSrc || reveal.currentSrc === base.currentSrc) return null

  const revealStyle = styleOf(reveal)
  const baseStyle = styleOf(base)
  const value = range.valueAsNumber
  const inset = /^inset\(0px (\d+(?:\.\d+)?)% 0px 0px\)$/.exec(revealStyle.clipPath)
  if (!inset || !(value >= 0 && value <= 100) || !close(Number(inset[1]), 100 - value) ||
    !revealStyle.gridArea || revealStyle.gridArea === 'auto' || revealStyle.gridArea !== baseStyle.gridArea ||
    revealStyle.position !== 'static' || baseStyle.position !== 'static' ||
    revealStyle.zIndex !== 'auto' || baseStyle.zIndex !== 'auto') return null

  const knob = styleOf(art, '::before')
  const divider = styleOf(art, '::after')
  const split = artBox.width * value / 100
  const emptyDecoration = (style) =>
    style.content === '""' && style.display === 'block' && style.position === 'absolute' &&
    style.pointerEvents === 'none' && neutralPaint(style, ['transform']) && noValue(style.clipPath) &&
    close(parseFloat(style.left), split)
  if (!emptyDecoration(knob) || !emptyDecoration(divider) ||
    !(/^[1-9]\d*$/.test(knob.zIndex)) || !['auto', '0'].includes(divider.zIndex) ||
    knob.borderTopLeftRadius !== '50%' || knob.borderTopRightRadius !== '50%' ||
    knob.borderBottomLeftRadius !== '50%' || knob.borderBottomRightRadius !== '50%' ||
    !(parseFloat(knob.width) > 0) || !close(parseFloat(knob.width), parseFloat(knob.height)) ||
    !close(parseFloat(knob.top), artBox.height / 2) ||
    !close(parseFloat(divider.width), 0) || !close(parseFloat(divider.top), 0) ||
    !close(parseFloat(divider.height), artBox.height) || !noValue(divider.transform) ||
    divider.borderLeftStyle !== 'solid' || !(parseFloat(divider.borderLeftWidth) > 0)) return null

  const outerSize = (dimension, edges) => parseFloat(knob[dimension]) +
    (knob.boxSizing === 'border-box' ? 0 : edges.reduce((sum, edge) =>
      sum + parseFloat(knob.getPropertyValue(`border-${edge}-width`)) +
      parseFloat(knob.getPropertyValue(`padding-${edge}`)), 0))
  const matrix = new view.DOMMatrixReadOnly(knob.transform === 'none' ? undefined : knob.transform)
  if (!matrix.is2D || matrix.a !== 1 || matrix.b !== 0 || matrix.c !== 0 || matrix.d !== 1 ||
    !close(matrix.e, -outerSize('width', ['left', 'right']) / 2) ||
    !close(matrix.f, -outerSize('height', ['top', 'bottom']) / 2)) return null

  if (doc.fullscreenElement || [':modal', ':popover-open'].some((selector) =>
    view.CSS.supports(`selector(${selector})`) && doc.querySelector(selector))) return null
  for (const outside of doc.querySelectorAll('body *')) {
    if (outside === owner || owner.contains(outside) || outside.contains(owner)) continue
    const style = styleOf(outside)
    if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) continue
    // Real-element geometry still exposes pointer-transparent overlays.
    if (Array.from(outside.getClientRects()).some((rect) => bounded(rect) &&
      rect.left < box.right - epsilon && rect.right > box.left + epsilon &&
      rect.top < box.bottom - epsilon && rect.bottom > box.top + epsilon)) return null
    for (const pseudo of ['::before', '::after']) {
      if (noPseudoPaint(outside, pseudo)) continue
      const position = styleOf(outside, pseudo).position
      if (position === 'fixed') return null
      // An absolute decoration on another branch can paint into this figure if both
      // branches use the same containing block. Local positioned artwork is independent.
      const containingBlock = style.position === 'static' ? outside.offsetParent ?? doc.body : outside
      if (position === 'absolute' && containingBlock.contains(owner)) return null
    }
  }

  return { kind: 'image-comparison', label: 'Comparison artwork' }
}
