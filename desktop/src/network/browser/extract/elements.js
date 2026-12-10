function walkText(ctx, node, parentId, path) {
  const text = node.textContent ?? ''
  if (!text.trim()) return
  const parent = composedParent(node)
  if (!parent) return
  const parentStyle = styleFor(parent)
  const range = node.ownerDocument.createRange()
  range.selectNodeContents(node)
  const rect = range.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const singleLine = parentStyle.direction === 'ltr' && parentStyle.overflow === 'visible' &&
    (parentStyle.textAlign === 'start' || parentStyle.textAlign === 'left') &&
    !/[\r\n]/.test(text) &&
    Array.from(range.getClientRects()).filter((line) => line.width > 0 && line.height > 0).length === 1
  ctx.textLength += text.length
  if (ctx.textLength > 256000) throw new Error('This page contains too much text to import.')
  add(ctx, { id: `node-${ctx.nodes.length}`, parentId, type: 'text', path, tag: 'text', text,
    ...(singleLine ? { singleLine: true } : {}),
    // Range bounds end exactly at glyph ink. A fractional edge can make Skia rewrap
    // the final glyph; retain the CSS line's available width, rounded outwards.
    box: { ...boxOf(ctx, rect), width: Math.max(Math.ceil(rect.width) + 1,
      Math.ceil(parent.getBoundingClientRect().right - rect.left -
        parseFloat(parentStyle.paddingRight || '0') -
        parseFloat(parentStyle.borderRightWidth || '0'))) },
    style: textStyleOf(ctx, parentStyle) })
}

function measureContent(ctx, element) {
  const { node, parentId, path, depth, tag, style, rect, contentsHidden } = element
  const frameDocument = tag === 'iframe' && !contentsHidden && rect.width > 0 && rect.height > 0
    ? readableFrameDocument(node) : null
  if (tag === 'iframe' && !contentsHidden && rect.width > 0 && rect.height > 0 && !frameDocument) {
    issue(ctx, path, 'Unsupported visible content: iframe. Only readable same-origin web pages are editable. Use Screenshot to capture its appearance.')
    return
  }
  if (ctx.rasterHomepage && node.ownerDocument === document && tag === 'figure' && typeof identifyImportRasterOwner === 'function' &&
    identifyImportRasterOwner(node)?.kind === 'image-comparison') {
    addRasterRegion(ctx, node, 'image-comparison', boxOf(ctx, rect), parentId, path, depth)
    return
  }
  if (unsupported.has(tag) || (tag.includes('-') && !node.shadowRoot)) {
    if (rect.width && rect.height) {
      const captureHint = tag.includes('-')
        ? ' Use Screenshot to capture its appearance.'
        : ''
      issue(ctx, path, `Unsupported visible content: ${tag}.${captureHint}`)
    }
    return
  }
  const svg = tag === 'svg' && !contentsHidden ? inlineSVG(node, style, rect) : null
  if (tag === 'svg' && !svg && !contentsHidden) {
    if (rect.width && rect.height) issue(ctx, path, 'Unsupported visible content: svg.')
    return
  }
  return { svg, frameDocument }
}

function measureEffects(ctx, element) {
  const { node, path, tag, style, rect, background } = element
  const videoScale = tag === 'video' ? measuredVideoScale(node, style, rect) : null
  const effects = tag === 'video' ? [...unsupportedEffects, 'translate', 'rotate', 'scale'] : unsupportedEffects
  for (const property of ['transform', ...effects]) {
    const value = style.getPropertyValue(property)
    if (property === 'transform' && (background || videoScale !== null)) continue
    if (value && value !== 'none') issue(ctx, path, `Unsupported ${property}: ${value.slice(0, 100)}.`)
  }
  const hasStackLevel = style.zIndex !== 'auto' && style.zIndex !== '0'
  const stackLevel = hasStackLevel ? rootPositionedStackLevel(node, style, rect) : 0
  if (style.mixBlendMode !== 'normal' || style.writingMode !== 'horizontal-tb' ||
    (!background && hasStackLevel && !stackLevel)) issue(ctx, path, 'Unsupported blending, writing mode or stacking order.')
  if (!supportedBorders(style))
    issue(ctx, path, 'Mixed border paints or unsupported border styles cannot be preserved yet.')
  if (!background && corners.some((corner) =>
    /%| /.test(style.getPropertyValue(`border-${corner}-radius`))))
    issue(ctx, path, 'Percentage or elliptical corner radii cannot be preserved yet.')
  if (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0)
    issue(ctx, path, 'CSS outlines cannot be preserved yet.')
  // Both axes must clip. Borders would move the clip inside the measured frame.
  const verticalViewport = ['auto', 'scroll'].includes(style.overflowY) &&
    ['auto', 'hidden', 'scroll'].includes(style.overflowX) && !node.scrollLeft &&
    node !== node.ownerDocument.scrollingElement && node.scrollHeight > node.clientHeight &&
    node.scrollWidth <= node.clientWidth &&
    edges(style, 'border', '-width').every((value) => value === 0)
  if (!verticalViewport && (node.scrollTop || node.scrollLeft || style.overflowX !== style.overflowY))
    issue(ctx, path, 'Scrolled or independently clipped containers cannot be preserved yet.')
  if (tag === 'li' && style.listStyleType !== 'none') issue(ctx, path, 'Generated list markers are not supported yet.')
  return { videoScale, stackLevel, verticalViewport }
}

function paintElement(ctx, element, svg, id, box) {
  const { node, parentId, path, tag, style, rect, contentsHidden, background } = element
  const { videoScale, stackLevel, verticalViewport } = measureEffects(ctx, element)
  if (!(rect.width > 0 && rect.height > 0)) return
  const measuredStyle = background?.style ?? styleOf(style)
  // Element and range rectangles already include the scroll offset. Freeze the viewport
  // as a clipped frame so offscreen rows remain editable without shifting them twice.
  if (verticalViewport) measuredStyle.overflow = 'hidden'
  // The propagated paint belongs to the canvas and is painted only once.
  if (node === node.ownerDocument.body && ctx.propagatedBodyColors.has(node.ownerDocument))
    measuredStyle['background-color'] = transparentBackground
  if (videoScale !== null && videoScale !== 1) {
    for (const corner of corners) {
      const radius = `border-${corner}-radius`
      const length = pixels(measuredStyle[radius])
      if (Number.isFinite(length)) measuredStyle[radius] = `${length * videoScale}px`
    }
  }
  const layer = { id, parentId, type: 'element', path, tag, box, style: measuredStyle, ...(svg && { svg }) }
  if (ctx.includeMetadata) {
    const attributes = importAttributes(node, tag)
    if (attributes) layer.attributes = attributes
  }
  add(ctx, layer)
  if (stackLevel) ctx.rootStackLevels.set(id, stackLevel)
  if ((tag === 'img' || tag === 'video') && !contentsHidden) ctx.imageSlots.push({ node, style, path, box, layer })
  const clipMargin = style.getPropertyValue('overflow-clip-margin')
  if (!contentsHidden && ['clip', 'hidden'].includes(style.overflow) &&
    (!clipMargin || clipMargin === '0px') && emptyEdges(style) && corners.every((corner) =>
      style.getPropertyValue(`border-${corner}-radius`) === '0px')) ctx.rectangularClips.add(node)
}

function walk(ctx, node, parentId, path, depth, background) {
  if (depth > 64) throw new Error('This page exceeds the 64-level import depth limit.')
  if (node.nodeType === Node.TEXT_NODE) return walkText(ctx, node, parentId, path)
  if (node.nodeType !== Node.ELEMENT_NODE) return
  const tag = node.tagName.toLowerCase()
  if (ignored.has(tag)) return
  const style = styleFor(node)
  if (style.display === 'none' || Number(style.opacity) === 0 ||
    clipsEntireBox(style.getPropertyValue('clip-path'))) return
  // The element's own box may still be painted, but its contents are skipped.
  const contentsHidden = style.getPropertyValue('content-visibility') === 'hidden'
  if (style.visibility !== 'visible') {
    const previousLength = ctx.nodes.length
    if (!contentsHidden) walkChildren(ctx, node, parentId, path, depth, false)
    if (ctx.nodes.length > previousLength && Number(style.zIndex) > 0) ctx.hiddenStackPaths.push(path)
    return
  }
  const rect = node.getBoundingClientRect()
  const element = { node, parentId, path, depth, tag, style, rect, contentsHidden, background }
  const content = measureContent(ctx, element)
  if (!content) return
  const { svg, frameDocument } = content
  const id = `node-${ctx.nodes.length}`
  const box = boxOf(ctx, rect)
  // A display:contents node has no box, but its rendered descendants still belong to the page.
  const hasBox = rect.width > 0 && rect.height > 0
  paintElement(ctx, element, svg, id, box)
  if (background) {
    if (depth >= 64) throw new Error('This page exceeds the 64-level import depth limit.')
    for (const disc of background.discs)
      add(ctx, { id: `node-${ctx.nodes.length}`, parentId: id, type: 'element', path: `${path}/${disc.tag}`, ...disc })
    return
  }
  if (tag === 'img' || tag === 'video' || svg || contentsHidden) return
  if (tag === 'iframe') {
    if (frameDocument) walkFrame(ctx, node, frameDocument, style, rect, id, path, depth)
    return
  }
  const gridCaptured = hasBox && node.ownerDocument === document && captureWorkbenchGrid(ctx, node, style)
  if (gridCaptured) addRasterRegion(ctx, node, 'workbench-grid', box, id, `${path}/::before`, depth + 1)
  const firstChild = ctx.nodes.length
  walkChildren(ctx, node, hasBox ? id : parentId, path, depth)
  addGenerated(ctx, node, style, rect, hasBox ? id : null, path, depth, firstChild, gridCaptured)
}
