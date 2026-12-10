function supportedBorders(style) {
  const borders = sides.filter((side) => parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0)
  const colors = borders.map((side) => style.getPropertyValue(`border-${side}-color`))
  const styles = borders.map((side) => style.getPropertyValue(`border-${side}-style`))
  return new Set(colors).size <= 1 && new Set(styles).size <= 1 &&
    styles.every((value) => ['solid', 'dashed', 'dotted', 'none'].includes(value))
}

function pixels(value) {
  return /^-?(?:[0-9]*\.)?[0-9]+px$/.test(value) ? parseFloat(value) : NaN
}

function edges(style, prefix, suffix = '') {
  return sides.map((side) => pixels(style.getPropertyValue(`${prefix}-${side}${suffix}`)))
}

function borderBoxSize(style, border = edges(style, 'border', '-width'), padding = edges(style, 'padding')) {
  const horizontal = border[1] + border[3] + padding[1] + padding[3]
  const vertical = border[0] + border[2] + padding[0] + padding[2]
  const cssWidth = pixels(style.width)
  const cssHeight = pixels(style.height)
  return {
    width: style.boxSizing === 'border-box' ? Math.max(cssWidth, horizontal) : cssWidth + horizontal,
    height: style.boxSizing === 'border-box' ? Math.max(cssHeight, vertical) : cssHeight + vertical
  }
}

function positionedPseudoBox(ctx, style, owner, rect) {
  if (!['relative', 'absolute'].includes(owner.position) || owner.display === 'inline') return null
  const [topBorder, rightBorder, bottomBorder, leftBorder] = edges(owner, 'border', '-width')
  const [mt, mr, mb, ml] = edges(style, 'margin')
  const { width, height } = borderBoxSize(style)
  const left = pixels(style.left)
  const top = pixels(style.top)
  const offsetX = Number.isFinite(left) ? left + ml :
    rect.width - leftBorder - rightBorder - pixels(style.right) - mr - width
  const offsetY = Number.isFinite(top) ? top + mt :
    rect.height - topBorder - bottomBorder - pixels(style.bottom) - mb - height
  const transform = new DOMMatrixReadOnly(style.transform === 'none' ? undefined : style.transform)
  if (!transform.is2D || transform.a !== 1 || transform.b !== 0 || transform.c !== 0 || transform.d !== 1) return null
  const x = leftBorder + offsetX + transform.e
  const y = topBorder + offsetY + transform.f
  if (![x, y, width, height].every(Number.isFinite)) return null
  if (y < 0 || width < 0 || height < 0 || y + height > rect.height + 1 / 64) return null
  return boxOf(ctx, { x: rect.x + x, y: rect.y + y, width, height })
}

function inlineSVG(element, style, rect) {
  const path = element.firstElementChild
  if (element.namespaceURI !== 'http://www.w3.org/2000/svg' ||
    element.childElementCount !== 1 || path?.localName !== 'path' ||
    path.namespaceURI !== element.namespaceURI || path.childElementCount ||
    !element.hasAttribute('viewBox') || !emptyEdges(style) || !untransformedAncestors(element) ||
    ![style.overflowX, style.overflowY].every((value) => ['visible', 'hidden', 'clip'].includes(value)) ||
    !(rect.width > 0 && rect.height > 0)) return null
  const aspectRatio = element.preserveAspectRatio.animVal
  if (aspectRatio.align !== SVGPreserveAspectRatio.SVG_PRESERVEASPECTRATIO_XMIDYMID ||
    aspectRatio.meetOrSlice !== SVGPreserveAspectRatio.SVG_MEETORSLICE_MEET) return null
  const pathStyle = styleFor(path)
  if (!untransformed(pathStyle) || pathStyle.visibility !== 'visible' ||
    pathStyle.display === 'none' || pathStyle.stroke !== 'none' ||
    pathStyle.mixBlendMode !== 'normal' || pathStyle.opacity !== '1' ||
    pathStyle.fillOpacity !== '1' ||
    ['marker-start', 'marker-mid', 'marker-end', ...unsupportedEffects].some((property) => {
      const value = pathStyle.getPropertyValue(property)
      return value && value !== 'none'
    })) return null
  const data = pathStyle.getPropertyValue('d')
  const d = data ? /^path\("([a-z\d+.,\s-]+)"\)$/i.exec(data)?.[1] : path.getAttribute('d')
  const fill = pathStyle.fill
  if (!d || d.length > 16384 || !/^[Mm][MmLlHhVvCcSsQqTtAaZzEe0-9+.,\s-]*$/.test(d) ||
    !/^rgba?\([0-9.,%\s]+\)$/.test(fill)) return null
  const { x, y, width, height } = element.viewBox.animVal
  if (!(width > 0 && height > 0)) return null
  return { d, fill, fillRule: pathStyle.fillRule, viewBox: { x, y, width, height } }
}

function intersects(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x &&
    a.y < b.y + b.height && a.y + a.height > b.y
}

function overlapsPaintedBounds(ctx, box, layer) {
  if (!intersects(box, layer.box)) return false
  for (let parent = ctx.nodesById.get(layer.parentId); parent; parent = ctx.nodesById.get(parent.parentId)) {
    if (['hidden', 'clip'].includes(parent.style.overflow) && !intersects(box, parent.box)) return false
  }
  return true
}

function visibleGenerated(style) {
  return style.content && !['none', 'normal'].includes(style.content) &&
    style.display !== 'none' && style.visibility === 'visible' && Number(style.opacity) !== 0 &&
    !clipsEntireBox(style.clipPath)
}

function unpaintedGeneratedBox(style) {
  const transparent = 'rgba(0, 0, 0, 0)'
  return style.content === '""' && !style.display.split(' ').includes('list-item') &&
    style.backgroundColor === transparent && style.boxShadow === 'none' &&
    style.outlineStyle === 'none' && style.appearance === 'none' &&
    [style.overflowX, style.overflowY].every((value) => ['visible', 'hidden', 'clip'].includes(value)) &&
    sides.every((side) => style.getPropertyValue(`border-${side}-width`) === '0px' ||
      style.getPropertyValue(`border-${side}-color`) === transparent) &&
    unsupportedEffects.every((property) => {
      const value = style.getPropertyValue(property)
      return !value || value === 'none'
    })
}

function horizontalRuleScale(style) {
  const scale = style.getPropertyValue('scale')
  if (['1', '1 1'].includes(scale)) return 1
  const [horizontal, vertical, ...otherAxes] = scale.split(' ')
  const factor = Number(horizontal)
  const [originX] = style.transformOrigin.split(' ')
  return horizontal && vertical === '1' && !otherAxes.length && factor >= 0 && factor <= 1 &&
    pixels(originX) === 0 && style.transform === 'none' ? factor : null
}

function emptyEdges(style) {
  return edges(style, 'padding').every((value) => value === 0) &&
    edges(style, 'border', '-width').every((value) => value === 0)
}

function measuredCircleStyle(style, diameter, scale) {
  const measured = styleOf(style)
  const radius = `${diameter / 2}px`
  for (const corner of corners) measured[`border-${corner}-radius`] = radius
  measured['border-radius'] = radius
  for (const side of sides) measured[`border-${side}-width`] = `${pixels(style.getPropertyValue(`border-${side}-width`)) * scale}px`
  return measured
}

function circleDiscs(ctx, element, owner, rect, size, scale) {
  // CSS resolves the insets in the unscaled circle. The measured box already includes its transform.
  const base = boxOf(ctx, rect)
  const unscaled = { x: rect.x, y: rect.y, width: size, height: size }
  const discs = []
  for (const tag of ['::before', '::after']) {
    const style = styleFor(element, tag)
    const shape = visibleGenerated(style) && style.position === 'absolute' && untransformed(style) &&
      style.zIndex === 'auto' && emptyEdges(style) && style.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
      corners.every((corner) => style.getPropertyValue(`border-${corner}-radius`) === '50%') &&
      pseudoShape(ctx, style, owner, unscaled, element, tag)
    if (!shape || shape.box.width <= 0 || shape.box.width !== shape.box.height || shape.box.width >= size ||
      Math.abs(shape.box.x - base.x + (shape.box.width - size) / 2) > 1 / 32 ||
      Math.abs(shape.box.y - base.y + (shape.box.height - size) / 2) > 1 / 32) return null
    const width = shape.box.width * scale
    const box = { x: base.x + (shape.box.x - base.x) * scale, y: base.y + (shape.box.y - base.y) * scale,
      width, height: width }
    discs.push({ tag, box, style: measuredCircleStyle(style, width, scale) })
  }
  return discs[0].box.width > discs[1].box.width ? discs : null
}

function isolatedCircleChild(ctx, parent, children) {
  const owner = styleFor(parent)
  if (!ctx.rectangularClips.has(parent.parentElement) || owner.isolation !== 'isolate' ||
    owner.position !== 'relative' || !['block', 'grid'].includes(owner.display) || parent.getClientRects().length !== 1 ||
    !plainGridCell(owner) || !untransformedAncestors(parent)) return null
  const negative = children.flatMap((child, index) => {
    if (child.nodeType !== Node.ELEMENT_NODE) return []
    const style = styleFor(child)
    return Number(style.zIndex) < 0 ? [{ child, index, style }] : []
  })
  if (negative.length !== 1) return null
  const [{ child, index, style }] = negative
  const positioned = style.position === 'absolute' ||
    (style.position === 'relative' && owner.display === 'grid' && style.transform === 'none')
  if (child.localName !== 'div' || child.firstElementChild || child.textContent.trim() ||
    style.display !== 'block' || style.visibility !== 'visible' ||
    !['', 'visible'].includes(style.getPropertyValue('content-visibility')) ||
    !positioned || style.zIndex !== '-1' || style.opacity !== '1' ||
    style.overflowX !== 'visible' || style.overflowY !== 'visible' || style.boxShadow !== 'none' ||
    style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.rotate !== 'none' ||
    !['', '1', 'normal'].includes(style.getPropertyValue('zoom')) ||
    !corners.every((corner) => style.getPropertyValue(`border-${corner}-radius`) === '50%')) return null
  const border = edges(style, 'border', '-width')
  if (!(border[0] > 0) || border.some((width) => width !== border[0]) ||
    sides.some((side) => style.getPropertyValue(`border-${side}-style`) !== 'solid')) return null
  const matrix = new DOMMatrixReadOnly(style.transform === 'none' ? undefined : style.transform)
  if (!matrix.is2D || matrix.a !== 1 || matrix.b !== 0 || matrix.c !== 0 || matrix.d !== 1 ||
    (style.translate !== 'none' && !/^-?(?:\d*\.)?\d+(?:px|%)(?: -?(?:\d*\.)?\d+(?:px|%))?$/.test(style.translate))) return null
  const scale = style.scale === 'none' ? 1 : Number(style.scale)
  const { width, height } = borderBoxSize(style)
  const rect = child.getBoundingClientRect()
  if (!(scale > 0 && scale <= 1) || !(width > 0) || width !== height ||
    Math.abs(rect.width - width * scale) > 1 / 32 || Math.abs(rect.height - height * scale) > 1 / 32) return null
  const discs = circleDiscs(ctx, child, style, rect, width, scale)
  return discs ? { index, discs, style: measuredCircleStyle(style, Math.min(rect.width, rect.height), scale) } : null
}

function untransformed(style) {
  return ['', '1', 'normal'].includes(style.getPropertyValue('zoom')) &&
    ['transform', 'translate', 'rotate', 'scale', 'perspective'].every((property) => {
      const value = style.getPropertyValue(property)
      return !value || value === 'none'
    })
}

function untransformedAncestors(element) {
  for (let ancestor = element; ancestor; ancestor = ancestor.parentElement)
    if (!untransformed(styleFor(ancestor))) return false
  return true
}

function plainGridCell(style) {
  return style.order === '0' && style.zIndex === 'auto' && style.opacity === '1' &&
    style.mixBlendMode === 'normal' && style.boxShadow === 'none' &&
    style.overflowX === 'visible' && style.overflowY === 'visible' && untransformed(style)
}

function staticRuleBox(ctx, style, owner, rect, element) {
  const scale = horizontalRuleScale(style)
  if (owner.display !== 'block' || owner.position !== 'static' || !plainGridCell(owner) ||
    element.firstElementChild || element.textContent.trim() ||
    visibleGenerated(styleFor(element, '::after')) ||
    style.position !== 'static' || style.transform !== 'none' || scale === null) return null
  if (!emptyEdges(owner) || !emptyEdges(style) || edges(style, 'margin').some((value) => value !== 0)) return null
  const { width, height } = borderBoxSize(style)
  if (width <= 0 || height <= 0 || height >= width ||
    Math.abs(width - rect.width) > 1 / 64 || Math.abs(height - rect.height) > 1 / 64) return null
  return boxOf(ctx, { x: rect.x, y: rect.y, width: rect.width * scale, height: rect.height })
}

function overlappingGridCells(ctx, element, box) {
  return [...element.parentElement.children].filter((sibling) => sibling !== element &&
    intersects(box, boxOf(ctx, sibling.getBoundingClientRect())))
}

function escapedGridCircle(ctx, style, owner, element, box, ownerBox) {
  const escaped = Math.max(ownerBox.x - box.x, box.x + box.width - ownerBox.x - ownerBox.width)
  if (!ctx.gridDecorations.has(element.parentElement) || owner.position !== 'relative' ||
    !plainGridCell(owner) || box.width <= 0 || box.width !== box.height || escaped > box.width / 2 ||
    !untransformedAncestors(element.parentElement) || style.zIndex !== 'auto' ||
    !corners.every((corner) => style.getPropertyValue(`border-${corner}-radius`) === '50%')) return false
  return overlappingGridCells(ctx, element, box).every((cell) => {
    const rule = styleFor(cell, '::before')
    return visibleGenerated(rule) && staticRuleBox(ctx, rule, styleFor(cell), cell.getBoundingClientRect(), cell)
  })
}
