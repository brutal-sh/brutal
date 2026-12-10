function clipsEntireBox(clip) {
  const inset = /^inset\(([^()]*)\)$/.exec(clip)
  if (!inset) return false
  const offsets = inset[1].split(' round ')[0].trim().split(/\s+/)
  if (offsets.length > 4) return false
  // Opposing percentage insets that meet or overlap leave no painted area.
  const [top, right = top, bottom = top, left = right] = offsets.map((offset) =>
    /^[-+]?(?:\d*\.)?\d+%$/.test(offset) ? parseFloat(offset) : /^(?:0px|0)$/.test(offset) ? 0 : NaN)
  return top + bottom >= 100 || right + left >= 100
}

function hidesDisclosureBody(element) {
  if (element.localName !== 'details') return false
  // A closed disclosure body can still report nonzero layout boxes.
  if (!CSS.supports('selector(::details-content)')) return !element.open
  return styleFor(element, '::details-content').getPropertyValue('content-visibility') === 'hidden'
}

function isShadowSlot(node) {
  const view = node?.ownerDocument?.defaultView
  return !!view && node instanceof view.HTMLSlotElement && node.getRootNode() instanceof view.ShadowRoot
}

function composedChildren(element) {
  const assigned = isShadowSlot(element) ? element.assignedNodes() : []
  return assigned.length ? assigned : (element.shadowRoot ?? element).childNodes
}

function composedParent(node) {
  if (node.assignedSlot) return node.assignedSlot
  const view = node.ownerDocument?.defaultView
  if (view && node.parentNode instanceof view.ShadowRoot) return node.parentNode.host
  const parent = node.parentElement
  // Unassigned light children and fallback beneath an occupied slot are not rendered.
  if (parent?.shadowRoot || (isShadowSlot(parent) && parent.assignedNodes().length)) return null
  return parent
}

function containsComposedNode(root, node) {
  for (let current = node; current;) {
    if (current === root) return true
    const owner = current.ownerDocument
    const frame = current === owner?.documentElement ? owner.defaultView?.frameElement : null
    current = frame?.contentDocument === owner ? frame : composedParent(current)
  }
  return false
}

function walkChildren(ctx, element, parentId, path, depth, includeText = true) {
  const composed = Array.from(composedChildren(element))
  const children = includeText ? composed : composed.filter((child) => child.nodeType === Node.ELEMENT_NODE)
  const walkChild = (child, index, background) => walk(ctx, child, parentId,
    `${path}/${child.nodeType === Node.TEXT_NODE ? 'text()' : child.nodeName.toLowerCase()}[${index}]`, depth + 1, background)
  if (hidesDisclosureBody(element)) {
    const first = children.findIndex((child) => child.localName === 'summary')
    if (first >= 0) walkChild(children[first], first)
    else if (includeText) issue(ctx, path, 'The browser-generated disclosure summary is not supported yet.')
    return
  }
  const decorations = includeText && parentId && styleFor(element).display === 'grid' ? [] : null
  const firstChild = ctx.nodes.length
  if (decorations) ctx.gridDecorations.set(element, decorations)
  const background = includeText && parentId ? isolatedCircleChild(ctx, element, children) : null
  // A negative child of this isolated frame paints over its background and below its foreground.
  if (background) walkChild(children[background.index], background.index, background)
  children.forEach((child, index) => {
    if (index !== background?.index) walkChild(child, index)
  })
  if (decorations) {
    ctx.gridDecorations.delete(element)
    // These decorations share the grid's positioned paint layer, above the ordinary cell boxes.
    const ordinaryChildren = ctx.nodes.slice(firstChild)
    for (const { ownerPath, paint } of decorations) {
      const overlapsForeignDescendant = ordinaryChildren.some((layer) => layer.parentId !== parentId &&
        !layer.path.startsWith(`${ownerPath}/`) && overlapsPaintedBounds(ctx, paint.box, layer))
      if (overlapsForeignDescendant) issue(ctx, ownerPath, `Generated ${paint.tag} content is not supported yet.`)
      else add(ctx, { id: `node-${ctx.nodes.length}`, parentId, ...paint })
    }
  }
}

function rootPositionedStackLevel(node, style, rect) {
  const document = node.ownerDocument
  const level = Number(style.zIndex)
  if ((style.position !== 'sticky' && style.position !== 'absolute') ||
    !Number.isInteger(level) || level <= 0 ||
    composedParent(node) !== document.body || !rect.width || !rect.height ||
    document.scrollingElement !== document.documentElement ||
    document.body.getClientRects().length !== 1) return 0
  if (document.fullscreenElement || [':modal', ':popover-open'].some((selector) =>
    CSS.supports(`selector(${selector})`) && document.querySelector(selector))) return 0
  for (const layoutStyle of [style, styleFor(document.documentElement), styleFor(document.body)]) {
    if (!['', '1', 'normal'].includes(layoutStyle.getPropertyValue('zoom')) ||
      ['transform', 'translate', 'rotate', 'scale', 'perspective'].some((property) => {
        const value = layoutStyle.getPropertyValue(property)
        return value && value !== 'none'
      })) return 0
  }
  return level
}

function paintOrderedNodes(ctx) {
  if (!ctx.rootStackLevels.size) return ctx.nodes
  for (const path of ctx.hiddenStackPaths)
    issue(ctx, path, 'Unsupported stacking order for visible children of a hidden stacking context.')
  const layersByParent = new Map()
  for (const layer of ctx.nodes) {
    const siblings = layersByParent.get(layer.parentId) ?? []
    siblings.push(layer)
    layersByParent.set(layer.parentId, siblings)
  }
  const ordered = []
  function visit(parentId) {
    const siblings = layersByParent.get(parentId)
    if (!siblings) return
    // Positive root contexts paint above ordinary children and generated decorations.
    // The stable sort preserves tree order at equal stack levels.
    if (siblings.some(({ id }) => ctx.rootStackLevels.has(id)))
      siblings.sort((a, b) => (ctx.rootStackLevels.get(a.id) ?? 0) - (ctx.rootStackLevels.get(b.id) ?? 0))
    for (const layer of siblings) {
      ordered.push(layer)
      visit(layer.id)
    }
  }
  visit(null)
  return ordered
}

function readableFrameDocument(frame) {
  const child = frame.contentDocument
  if (!child?.defaultView || child.documentElement?.localName !== 'html' ||
    child.documentElement.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
    child.body?.localName !== 'body') return null
  const url = new URL(child.URL)
  return ['http:', 'https:'].includes(url.protocol) && url.origin === location.origin ? child : null
}

function walkFrame(ctx, frame, child, style, rect, parentId, path, depth) {
  const view = child.defaultView
  const root = child.documentElement
  const body = child.body
  if (child.readyState !== 'complete' || child.fonts.status !== 'loaded') {
    issue(ctx, path, 'The iframe is still loading. Wait for it to finish and import again.')
    return
  }
  const rootStyle = styleFor(root)
  const borders = edges(style, 'border', '-width')
  const padding = edges(style, 'padding')
  const width = rect.width - borders[1] - borders[3] - padding[1] - padding[3]
  const height = rect.height - borders[0] - borders[2] - padding[0] - padding[2]
  if (!untransformedAncestors(frame) || !untransformed(rootStyle) ||
    rootStyle.display === 'none' || rootStyle.visibility !== 'visible' ||
    rootStyle.writingMode !== 'horizontal-tb' || rootStyle.opacity !== '1' ||
    rootStyle.mixBlendMode !== 'normal' ||
    unsupportedEffects.some((property) => {
      const value = rootStyle.getPropertyValue(property)
      return value && value !== 'none'
    }) ||
    corners.some((corner) => style.getPropertyValue(`border-${corner}-radius`) !== '0px') ||
    !(width > 0 && height > 0) || root.clientWidth !== view.innerWidth ||
    root.clientHeight !== view.innerHeight) {
    issue(ctx, path, 'This iframe uses viewport styling or scrollbars that editable import cannot preserve. Use Screenshot to capture its appearance.')
    return
  }
  if (depth > 62) throw new Error('This page exceeds the 64-level import depth limit.')
  ctx.observedFrames.set(frame, child)
  const paint = bodyCanvasColor(rootStyle, body, styleFor(body))
  if (paint) ctx.propagatedBodyColors.set(child, paint)
  const x = rect.x + borders[3] + padding[3]
  const y = rect.y + borders[0] + padding[0]
  const id = `node-${ctx.nodes.length}`
  add(ctx, { id, parentId, type: 'element', path: `${path}/viewport`, tag: 'iframe viewport',
    box: boxOf(ctx, { x, y, width, height }),
    style: { 'background-color': paint ?? rootStyle.backgroundColor, overflow: 'hidden' } })
  // Child rectangles are already relative to the live child viewport, including its scroll.
  const previousOffset = ctx.frameOffset
  ctx.frameOffset = { x: previousOffset.x + x, y: previousOffset.y + y }
  try {
    walk(ctx, body, id, `${path}/viewport/body`, depth + 2)
  } finally {
    ctx.frameOffset = previousOffset
  }
}
