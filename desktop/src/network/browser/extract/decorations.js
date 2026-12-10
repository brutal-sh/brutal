function chevronLabel(style, owner, element) {
  // The supported flex line contains one anonymous label followed by an empty chevron.
  const label = element.firstChild
  if (element.localName !== 'summary' || element.childNodes.length !== 1 ||
    label?.nodeType !== Node.TEXT_NODE || !label.textContent.trim() ||
    owner.display !== 'flex' || owner.writingMode !== 'horizontal-tb' || owner.flexDirection !== 'row' || owner.flexWrap !== 'nowrap' ||
    owner.alignItems !== 'center' || !['normal', 'flex-start'].includes(owner.justifyContent) ||
    !['start', 'left'].includes(owner.textAlign) || owner.textIndent !== '0px' ||
    owner.whiteSpace !== 'nowrap' || owner.listStyleType !== 'none' ||
    owner.overflowX !== 'visible' || owner.overflowY !== 'visible' ||
    !['none', 'normal'].includes(styleFor(element, '::before').content) ||
    style.position !== 'static' || style.order !== '0' || style.flexGrow !== '0' ||
    !['0', '1'].includes(style.flexShrink) || style.flexBasis !== 'auto' ||
    style.alignSelf !== 'auto' || style.minWidth !== 'auto' || style.minHeight !== 'auto' ||
    style.maxWidth !== 'none' || style.maxHeight !== 'none' ||
    style.backgroundColor !== 'rgba(0, 0, 0, 0)' ||
    !['view-box', 'border-box'].includes(style.transformBox)) return null
  return label
}

function flexChevron(ctx, style, owner, rect, element) {
  const label = chevronLabel(style, owner, element)
  if (!label) return null

  const padding = edges(style, 'padding')
  const border = edges(style, 'border', '-width')
  if (padding.some((value) => value !== 0) || border[0] !== 0 || border[3] !== 0 ||
    border[1] <= 0 || border[1] !== border[2] || style.borderRightStyle !== 'solid' ||
    style.borderBottomStyle !== 'solid' || corners.some((corner) =>
      style.getPropertyValue(`border-${corner}-radius`) !== '0px')) return null

  // Match the two centered quarter-diagonal orientations with optional vertical translation.
  const transform = new DOMMatrixReadOnly(style.transform === 'none' ? undefined : style.transform)
  const diagonal = Math.SQRT1_2 * Math.sign(transform.a)
  if (!transform.is2D || transform.e !== 0 || !Number.isFinite(transform.f) ||
    diagonal === 0 || ![transform.a, transform.b, -transform.c, transform.d].every((value) =>
      Math.abs(value - diagonal) <= 0.000001)) return null
  const rotation = diagonal > 0 ? 45 : -135
  const { width, height } = borderBoxSize(style, border, padding)
  const epsilon = 1 / 32
  const [originX, originY, originZ = '0px'] = style.transformOrigin.split(' ')
  if (!(width > 0) || width !== height || ![pixels(originX), pixels(originY)].every((coordinate) =>
    Math.abs(coordinate - width / 2) <= epsilon) || pixels(originZ) !== 0) return null

  // Range gives viewport coordinates. CSS transforms or zoom on its ancestors would
  // put those measurements in a different coordinate space from the flex line.
  if (!untransformedAncestors(element)) return null
  const range = element.ownerDocument.createRange()
  range.selectNodeContents(label)
  const [text, ...otherLines] = range.getClientRects()
  const [borderTop, borderRight, borderBottom, borderLeft] = edges(owner, 'border', '-width')
  const [paddingTop, paddingRight, paddingBottom, paddingLeft] = edges(owner, 'padding')
  const [marginTop, marginRight, marginBottom, marginLeft] = edges(style, 'margin')
  const gap = pixels(owner.columnGap)
  const contentLeft = rect.left + borderLeft + paddingLeft
  const contentTop = rect.top + borderTop + paddingTop
  const contentBottom = rect.bottom - borderBottom - paddingBottom
  const rightmostX = rect.right - borderRight - paddingRight - marginRight - width
  if (!text || otherLines.length || !(text.width > 0) || Math.abs(text.left - contentLeft) > epsilon ||
    marginTop !== 0 || marginBottom !== 0 || !(marginLeft >= 0) || !(marginRight >= 0) ||
    !(gap >= 0) || contentBottom - contentTop < height) return null
  const preferredX = text.right + gap + marginLeft
  if (!Number.isFinite(rightmostX) || preferredX > rightmostX + epsilon) return null
  const x = Math.abs(preferredX - rightmostX) <= epsilon ? rightmostX : preferredX
  const y = (contentTop + contentBottom - height) / 2 + transform.f
  const outset = (Math.SQRT2 - 1) * width / 2
  if (![x, y].every(Number.isFinite) || x - outset < text.right ||
    x + width + outset > rect.right || y - outset < rect.top ||
    y + height + outset > rect.bottom) return null
  return { box: boxOf(ctx, { x, y, width, height }), rotation }
}

function supportsPseudoShape(style, owner, ruleScale, scaledRule) {
  if (scaledRule && (!emptyEdges(style) || !corners.every((corner) =>
    style.getPropertyValue(`border-${corner}-radius`) === '0px'))) return false
  if (style.content !== '""' || style.display !== 'block' ||
    !['visible', 'hidden', 'clip'].includes(owner.overflowX) ||
    !['visible', 'hidden', 'clip'].includes(owner.overflowY) ||
    owner.direction !== 'ltr' || style.direction !== 'ltr' ||
    style.mixBlendMode !== 'normal' || style.writingMode !== 'horizontal-tb' ||
    !['auto', '0'].includes(style.zIndex) || style.backgroundClip !== 'border-box' ||
    style.boxShadow !== 'none' || style.outlineStyle !== 'none' ||
    !supportedBorders(style) ||
    [...unsupportedEffects, 'translate', 'rotate', 'scale'].some((property) => {
      const value = style.getPropertyValue(property)
      return value && value !== 'none' && !(property === 'scale' && ruleScale !== null)
    })) return false
  return true
}

function pseudoShape(ctx, style, owner, rect, element, pseudo) {
  const ruleScale = horizontalRuleScale(style)
  const scaledRule = ruleScale !== null && ruleScale !== 1
  if (!supportsPseudoShape(style, owner, ruleScale, scaledRule)) return null
  const chevron = pseudo === '::after' && style.position === 'static'
    ? flexChevron(ctx, style, owner, rect, element) : null
  const rule = pseudo === '::before' && style.position === 'static' && ctx.gridDecorations.has(element.parentElement)
    ? staticRuleBox(ctx, style, owner, rect, element) : null
  const positioned = style.position === 'absolute' ? positionedPseudoBox(ctx, style, owner, rect) : null
  if (scaledRule && positioned) {
    if (positioned.height >= positioned.width || !untransformedAncestors(element)) return null
    positioned.width *= ruleScale
  }
  const box = chevron?.box ?? rule ?? positioned
  if (!box) return null
  const ownerBox = boxOf(ctx, rect)
  const escapes = box.x < ownerBox.x || box.x + box.width > ownerBox.x + ownerBox.width + 1 / 64
  if (escapes && !escapedGridCircle(ctx, style, owner, element, box, ownerBox)) return null
  if (rule && (overlappingGridCells(ctx, element, box).length || !untransformedAncestors(element.parentElement))) return null
  const computed = styleOf(style)
  const radii = corners.map((corner) => {
    const property = `border-${corner}-radius`
    const radius = computed[property]
    const px = box.width === box.height && /^\d+(?:\.\d+)?%$/.test(radius)
      ? box.width * (parseFloat(radius) / 100)
      : pixels(radius)
    computed[property] = `${px}px`
    return px
  })
  if (!radii.every(Number.isFinite) || radii[0] + radii[1] > box.width || radii[2] + radii[3] > box.width ||
    radii[0] + radii[3] > box.height || radii[1] + radii[2] > box.height) return null
  if (radii.every((radius) => radius === radii[0])) computed['border-radius'] = `${radii[0]}px`
  if (chevron) {
    computed['border-color'] = computed['border-right-color']
    computed['border-style'] = 'solid'
    return { ...chevron, style: computed }
  }
  return { box, style: computed, liftToGrid: Boolean(rule) || escapes }
}

function captureWorkbenchGrid(ctx, node, style) {
  if (!ctx.rasterHomepage || !node.matches('main .workbench') || style.position !== 'relative' ||
    style.isolation !== 'isolate' || style.overflow !== 'clip' || style.opacity !== '1' ||
    !style.backgroundColor.startsWith('rgb(') || !untransformed(style)) return false
  const grid = styleFor(node, '::before')
  const layers = grid.backgroundImage.match(/linear-gradient\(/g)
  return grid.content === '""' && grid.position === 'absolute' && grid.zIndex === '-1' &&
    grid.backgroundRepeat === 'repeat' && layers?.length === 2
}

function addRasterRegion(ctx, owner, kind, bounds, parentId, path, depth) {
  if (depth > 64) throw new Error('This page exceeds the 64-level import depth limit.')
  if ([...ctx.rasterRegions.values()].some((region) => region.kind === kind)) {
    issue(ctx, path, 'The page has multiple matching browser-rendered regions.')
    return
  }
  const id = `node-${ctx.nodes.length}`
  ctx.rasterRegions.set(id, { owner, kind, bounds })
  add(ctx, { id, parentId, type: 'element', path, tag: 'img', box: bounds, style: {}, rasterized: kind })
}

function addGenerated(ctx, node, owner, rect, id, path, depth, firstChild, gridCaptured) {
  const childEnd = ctx.nodes.length
  for (const pseudo of ['::before', '::after']) {
    if (gridCaptured && pseudo === '::before') continue
    const generated = styleFor(node, pseudo)
    // Measured text and child boxes already account for empty layout spacers.
    if (!visibleGenerated(generated) || unpaintedGeneratedBox(generated)) continue
    const shape = id && node.getClientRects().length === 1 && pseudoShape(ctx, generated, owner, rect, node, pseudo)
    // Positioned ::before can paint on either side of DOM descendants depending on their own
    // stacking contexts. If they overlap, retain the refusal until their ordering is supported.
    const overlapsChild = shape && pseudo === '::before' &&
      ctx.nodes.slice(firstChild, childEnd).some((child) => overlapsPaintedBounds(ctx, shape.box, child))
    if (!shape || overlapsChild) {
      issue(ctx, path, `Generated ${pseudo} content is not supported yet.`)
      continue
    }
    if (shape.box.width && shape.box.height) {
      if (depth >= 64) throw new Error('This page exceeds the 64-level import depth limit.')
      const { liftToGrid, ...paint } = shape
      const decoration = { type: 'element', path: `${path}/${pseudo}`, tag: pseudo, ...paint }
      if (liftToGrid) ctx.gridDecorations.get(node.parentElement).push({ ownerPath: path, paint: decoration })
      else add(ctx, { id: `node-${ctx.nodes.length}`, parentId: id, ...decoration })
    }
  }
}
