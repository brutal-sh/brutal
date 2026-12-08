// Fixed native operation. The picker can target an existing element; callers supply no page script or selector.
function extractPage(requestId, selected = false, phase = 'extract', expectedURL = location.href, macOS = false, dragToken = null) {
  const imageStateKey = '__openPenImportImages'
  const rasterRegistryKey = '__openPenImportRasterRegions'
  const rasterRegions = new Map()
  const rasterHomepage = macOS && !selected &&
    location.origin === 'https://brutal.sh' && location.pathname === '/'
  const imageSlots = []
  const gridDecorations = new WeakMap()
  const rectangularClips = new WeakSet()
  const transparentBackground = 'rgba(0, 0, 0, 0)'
  const propagatedBodyColors = new WeakMap()
  const observedFrames = new Map()
  let frameOffset = { x: 0, y: 0 }
  let origin = { x: 0, y: 0 }
  const diagnostics = []
  const nodes = []
  const nodesById = new Map()
  const rootStackLevels = new Map()
  const hiddenStackPaths = []
  let textLength = 0
  let imageLength = 0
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
  const issue = (path, message) => {
    if (diagnostics.length < 100) diagnostics.push({ path, message })
  }
  const boxOf = (rect) => ({ x: rect.x + frameOffset.x + scrollX - origin.x,
    y: rect.y + frameOffset.y + scrollY - origin.y,
    width: rect.width, height: rect.height })
  const styleFor = (element, pseudo) => element.ownerDocument.defaultView.getComputedStyle(element, pseudo)
  const styleOf = (style) => Object.fromEntries(properties.map((key) => [key, style.getPropertyValue(key)]))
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
  const standardFamilies = new Map()
  function macStandardFamily(locale) {
    if (standardFamilies.has(locale)) return standardFamilies.get(locale)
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
    standardFamilies.set(locale, family)
    return family
  }
  function textStyleOf(style) {
    const measured = styleOf(style)
    if (macOS) {
      // The internal default uses the CSS locale. WebKit's default sans-serif family is Helvetica.
      if (measured['font-family'] === '-webkit-standard')
        measured['font-family'] = macStandardFamily(style.getPropertyValue('-webkit-locale'))
      else if (measured['font-family'] === 'sans-serif') measured['font-family'] = 'Helvetica'
    }
    return measured
  }
  function add(node) {
    if (nodes.length >= 5000) throw new Error('This page exceeds the 5000-node import limit.')
    nodes.push(node)
    nodesById.set(node.id, node)
  }
  function paintedImageBytes(source, naturalWidth, naturalHeight, style, path, box, background) {
    if (sides.some((side) =>
      parseFloat(style.getPropertyValue(`padding-${side}`)) > 0 ||
      parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0)) {
      issue(path, 'Images with padding or borders are not supported by editable import yet.')
      return undefined
    }
    if (style.objectPosition !== '50% 50%') {
      issue(path, 'This image uses an unsupported object position.')
      return undefined
    }
    const desiredWidth = Math.ceil(box.width * devicePixelRatio)
    const desiredHeight = Math.ceil(box.height * devicePixelRatio)
    // Limit the raster density independently from the editable layer’s CSS dimensions.
    const density = Math.min(1, 4096 / desiredWidth, 4096 / desiredHeight,
      Math.sqrt(4000000 / (desiredWidth * desiredHeight)))
    const width = Math.max(1, Math.floor(desiredWidth * density))
    const height = Math.max(1, Math.floor(desiredHeight * density))
    try {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('No image encoder')
      if (background) {
        context.fillStyle = background
        context.fillRect(0, 0, width, height)
      }
      const fit = style.objectFit
      let drawWidth = width
      let drawHeight = height
      if (fit !== 'fill') {
        const widthScale = box.width / naturalWidth
        const heightScale = box.height / naturalHeight
        let scale = fit === 'cover' ? Math.max(widthScale, heightScale) : Math.min(widthScale, heightScale)
        if (fit === 'none') scale = 1
        if (fit === 'scale-down') scale = Math.min(1, scale)
        drawWidth = naturalWidth * scale * width / box.width
        drawHeight = naturalHeight * scale * height / box.height
      }
      context.drawImage(source, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight)
      const png = canvas.toDataURL('image/png')
      if (png.length > 3 * 1024 * 1024 || imageLength + png.length > 10 * 1024 * 1024)
        throw new Error('Image size limit')
      imageLength += png.length
      return png
    } catch {
      issue(path, 'Image pixels are unavailable or too large (including cross-origin images without CORS).')
      return undefined
    }
  }
  function imageBytes(element, style, path, box, background) {
    if (!element.complete || !element.naturalWidth || !element.naturalHeight) {
      issue(path, 'The image is not loaded. Wait for loading and import again.')
      return undefined
    }
    return paintedImageBytes(element, element.naturalWidth, element.naturalHeight, style, path, box, background)
  }
  function hasVideoOverlay(video) {
    return video.controls || Array.from(video.textTracks).some((track) =>
      track.mode === 'showing' && track.activeCues?.length)
  }
  function videoPosterURL(video) {
    if (hasVideoOverlay(video) || video.srcObject || video.error || video.seeking || !video.paused ||
      video.currentTime !== 0 || video.played.length || video.readyState !== video.HAVE_NOTHING ||
      !video.getAttribute('poster')?.trim()) return null
    // A video poster has no canvas source of its own. Use only a same-origin image request and
    // let canvas enforce origin cleanliness again if that request follows a redirect.
    try {
      const url = new URL(video.poster, video.ownerDocument.baseURI)
      return ['https:', 'http:'].includes(url.protocol) && url.origin === location.origin ? url.href : null
    } catch {
      return null
    }
  }
  function measuredVideoScale(video, style, rect) {
    if (style.transform === 'none') return null
    const { is2D, a: scale, b, c, d, e, f } = new DOMMatrixReadOnly(style.transform)
    if (!is2D || scale <= 0 || scale > 1 || d !== scale || b !== 0 || c !== 0 || e !== 0 || f !== 0)
      return null
    if (scale === 1) return 1
    if (style.display !== 'block' || !['fill', 'contain', 'cover'].includes(style.objectFit) ||
      style.boxShadow !== 'none' || !['', '1', 'normal'].includes(style.getPropertyValue('zoom'))) return null
    const parent = video.parentElement
    if (!parent || styleFor(parent).display !== 'block' || parent.childElementCount > 16 ||
      !untransformedAncestors(parent))
      return null
    // A transform establishes a stacking context. Keep this case to nonoverlapping in-flow siblings.
    for (const sibling of parent.children) {
      if (sibling === video) continue
      const siblingStyle = styleFor(sibling)
      if (siblingStyle.display === 'none') continue
      const siblingBox = sibling.getBoundingClientRect()
      if (siblingStyle.position !== 'static' || !untransformed(siblingStyle) ||
        siblingStyle.boxShadow !== 'none' ||
        (siblingBox.right > rect.left && siblingBox.left < rect.right &&
        siblingBox.bottom > rect.top && siblingBox.top < rect.bottom)) return null
    }
    return scale
  }
  function videoBytes(video, poster, style, path, box) {
    if (hasVideoOverlay(video)) {
      issue(path, 'Browser video controls and captions cannot be preserved in a still image.')
      return undefined
    }
    if (!video.srcObject && !video.error && !video.seeking) {
      if (poster && poster.url === videoPosterURL(video)) {
        return imageBytes(poster.image, style, path, box, style.backgroundColor)
      }
      // A paused, never-played video at zero with a poster may still be showing that poster even
      // after decoding its first frame. Only use decoded pixels when the distinction is known.
      if (video.readyState >= video.HAVE_CURRENT_DATA && video.videoWidth && video.videoHeight &&
        (!video.getAttribute('poster')?.trim() || !video.paused || video.currentTime > 0 || video.played.length)) {
        return paintedImageBytes(video, video.videoWidth, video.videoHeight, style, path, box, style.backgroundColor)
      }
    }
    issue(path, 'The visible video pixels are unavailable for editable import.')
    return undefined
  }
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

  function walkChildren(element, parentId, path, depth, includeText = true) {
    const composed = Array.from(composedChildren(element))
    const children = includeText ? composed : composed.filter((child) => child.nodeType === Node.ELEMENT_NODE)
    const walkChild = (child, index, background) => walk(child, parentId,
      `${path}/${child.nodeType === Node.TEXT_NODE ? 'text()' : child.nodeName.toLowerCase()}[${index}]`, depth + 1, background)
    if (hidesDisclosureBody(element)) {
      const first = children.findIndex((child) => child.localName === 'summary')
      if (first >= 0) walkChild(children[first], first)
      else if (includeText) issue(path, 'The browser-generated disclosure summary is not supported yet.')
      return
    }
    const decorations = includeText && parentId && styleFor(element).display === 'grid' ? [] : null
    const firstChild = nodes.length
    if (decorations) gridDecorations.set(element, decorations)
    const background = includeText && parentId ? isolatedCircleChild(element, children) : null
    // A negative child of this isolated frame paints over its background and below its foreground.
    if (background) walkChild(children[background.index], background.index, background)
    children.forEach((child, index) => {
      if (index !== background?.index) walkChild(child, index)
    })
    if (decorations) {
      gridDecorations.delete(element)
      // These decorations share the grid's positioned paint layer, above the ordinary cell boxes.
      const ordinaryChildren = nodes.slice(firstChild)
      for (const { ownerPath, paint } of decorations) {
        const overlapsForeignDescendant = ordinaryChildren.some((layer) => layer.parentId !== parentId &&
          !layer.path.startsWith(`${ownerPath}/`) && overlapsPaintedBounds(paint.box, layer))
        if (overlapsForeignDescendant) issue(ownerPath, `Generated ${paint.tag} content is not supported yet.`)
        else add({ id: `node-${nodes.length}`, parentId, ...paint })
      }
    }
  }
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
  function positionedPseudoBox(style, owner, rect) {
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
    return boxOf({ x: rect.x + x, y: rect.y + y, width, height })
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
  function overlapsPaintedBounds(box, layer) {
    if (!intersects(box, layer.box)) return false
    for (let parent = nodesById.get(layer.parentId); parent; parent = nodesById.get(parent.parentId)) {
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
  function circleDiscs(element, owner, rect, size, scale) {
    // CSS resolves the insets in the unscaled circle. The measured box already includes its transform.
    const base = boxOf(rect)
    const unscaled = { x: rect.x, y: rect.y, width: size, height: size }
    const discs = []
    for (const tag of ['::before', '::after']) {
      const style = styleFor(element, tag)
      const shape = visibleGenerated(style) && style.position === 'absolute' && untransformed(style) &&
        style.zIndex === 'auto' && emptyEdges(style) && style.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
        corners.every((corner) => style.getPropertyValue(`border-${corner}-radius`) === '50%') &&
        pseudoShape(style, owner, unscaled, element, tag)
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
  function isolatedCircleChild(parent, children) {
    const owner = styleFor(parent)
    if (!rectangularClips.has(parent.parentElement) || owner.isolation !== 'isolate' ||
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
    const discs = circleDiscs(child, style, rect, width, scale)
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
  function staticRuleBox(style, owner, rect, element) {
    const scale = horizontalRuleScale(style)
    if (owner.display !== 'block' || owner.position !== 'static' || !plainGridCell(owner) ||
      element.firstElementChild || element.textContent.trim() ||
      visibleGenerated(styleFor(element, '::after')) ||
      style.position !== 'static' || style.transform !== 'none' || scale === null) return null
    if (!emptyEdges(owner) || !emptyEdges(style) || edges(style, 'margin').some((value) => value !== 0)) return null
    const { width, height } = borderBoxSize(style)
    if (width <= 0 || height <= 0 || height >= width ||
      Math.abs(width - rect.width) > 1 / 64 || Math.abs(height - rect.height) > 1 / 64) return null
    return boxOf({ x: rect.x, y: rect.y, width: rect.width * scale, height: rect.height })
  }
  function overlappingGridCells(element, box) {
    return [...element.parentElement.children].filter((sibling) => sibling !== element &&
      intersects(box, boxOf(sibling.getBoundingClientRect())))
  }
  function escapedGridCircle(style, owner, element, box, ownerBox) {
    const escaped = Math.max(ownerBox.x - box.x, box.x + box.width - ownerBox.x - ownerBox.width)
    if (!gridDecorations.has(element.parentElement) || owner.position !== 'relative' ||
      !plainGridCell(owner) || box.width <= 0 || box.width !== box.height || escaped > box.width / 2 ||
      !untransformedAncestors(element.parentElement) || style.zIndex !== 'auto' ||
      !corners.every((corner) => style.getPropertyValue(`border-${corner}-radius`) === '50%')) return false
    return overlappingGridCells(element, box).every((cell) => {
      const rule = styleFor(cell, '::before')
      return visibleGenerated(rule) && staticRuleBox(rule, styleFor(cell), cell.getBoundingClientRect(), cell)
    })
  }
  function flexChevron(style, owner, rect, element) {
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
    return { box: boxOf({ x, y, width, height }), rotation }
  }
  function pseudoShape(style, owner, rect, element, pseudo) {
    const ruleScale = horizontalRuleScale(style)
    const scaledRule = ruleScale !== null && ruleScale !== 1
    if (scaledRule && (!emptyEdges(style) || !corners.every((corner) =>
      style.getPropertyValue(`border-${corner}-radius`) === '0px'))) return null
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
      })) return null
    const chevron = pseudo === '::after' && style.position === 'static'
      ? flexChevron(style, owner, rect, element) : null
    const rule = pseudo === '::before' && style.position === 'static' && gridDecorations.has(element.parentElement)
      ? staticRuleBox(style, owner, rect, element) : null
    const positioned = style.position === 'absolute' ? positionedPseudoBox(style, owner, rect) : null
    if (scaledRule && positioned) {
      if (positioned.height >= positioned.width || !untransformedAncestors(element)) return null
      positioned.width *= ruleScale
    }
    const box = chevron?.box ?? rule ?? positioned
    if (!box) return null
    const ownerBox = boxOf(rect)
    const escapes = box.x < ownerBox.x || box.x + box.width > ownerBox.x + ownerBox.width + 1 / 64
    if (escapes && !escapedGridCircle(style, owner, element, box, ownerBox)) return null
    if (rule && (overlappingGridCells(element, box).length || !untransformedAncestors(element.parentElement))) return null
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
  function captureWorkbenchGrid(node, style) {
    if (!rasterHomepage || !node.matches('main .workbench') || style.position !== 'relative' ||
      style.isolation !== 'isolate' || style.overflow !== 'clip' || style.opacity !== '1' ||
      !style.backgroundColor.startsWith('rgb(') || !untransformed(style)) return false
    const grid = styleFor(node, '::before')
    const layers = grid.backgroundImage.match(/linear-gradient\(/g)
    return grid.content === '""' && grid.position === 'absolute' && grid.zIndex === '-1' &&
      grid.backgroundRepeat === 'repeat' && layers?.length === 2
  }
  function addRasterRegion(owner, kind, bounds, parentId, path, depth) {
    if (depth > 64) throw new Error('This page exceeds the 64-level import depth limit.')
    if ([...rasterRegions.values()].some((region) => region.kind === kind)) {
      issue(path, 'The page has multiple matching browser-rendered regions.')
      return
    }
    const id = `node-${nodes.length}`
    rasterRegions.set(id, { owner, kind, bounds })
    add({ id, parentId, type: 'element', path, tag: 'img', box: bounds, style: {}, rasterized: kind })
  }
  function addGenerated(node, owner, rect, id, path, depth, firstChild, gridCaptured) {
    const childEnd = nodes.length
    for (const pseudo of ['::before', '::after']) {
      if (gridCaptured && pseudo === '::before') continue
      const generated = styleFor(node, pseudo)
      // Measured text and child boxes already account for empty layout spacers.
      if (!visibleGenerated(generated) || unpaintedGeneratedBox(generated)) continue
      const shape = id && node.getClientRects().length === 1 && pseudoShape(generated, owner, rect, node, pseudo)
      // Positioned ::before can paint on either side of DOM descendants depending on their own
      // stacking contexts. If they overlap, retain the refusal until their ordering is supported.
      const overlapsChild = shape && pseudo === '::before' &&
        nodes.slice(firstChild, childEnd).some((child) => overlapsPaintedBounds(shape.box, child))
      if (!shape || overlapsChild) {
        issue(path, `Generated ${pseudo} content is not supported yet.`)
        continue
      }
      if (shape.box.width && shape.box.height) {
        if (depth >= 64) throw new Error('This page exceeds the 64-level import depth limit.')
        const { liftToGrid, ...paint } = shape
        const decoration = { type: 'element', path: `${path}/${pseudo}`, tag: pseudo, ...paint }
        if (liftToGrid) gridDecorations.get(node.parentElement).push({ ownerPath: path, paint: decoration })
        else add({ id: `node-${nodes.length}`, parentId: id, ...decoration })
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
  function paintOrderedNodes() {
    if (!rootStackLevels.size) return nodes
    for (const path of hiddenStackPaths)
      issue(path, 'Unsupported stacking order for visible children of a hidden stacking context.')
    const layersByParent = new Map()
    for (const layer of nodes) {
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
      if (siblings.some(({ id }) => rootStackLevels.has(id)))
        siblings.sort((a, b) => (rootStackLevels.get(a.id) ?? 0) - (rootStackLevels.get(b.id) ?? 0))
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
  function walkFrame(frame, child, style, rect, parentId, path, depth) {
    const view = child.defaultView
    const root = child.documentElement
    const body = child.body
    if (child.readyState !== 'complete' || child.fonts.status !== 'loaded') {
      issue(path, 'The iframe is still loading. Wait for it to finish and import again.')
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
      issue(path, 'This iframe uses viewport styling or scrollbars that editable import cannot preserve. Use Screenshot to capture its appearance.')
      return
    }
    if (depth > 62) throw new Error('This page exceeds the 64-level import depth limit.')
    observedFrames.set(frame, child)
    const paint = bodyCanvasColor(rootStyle, body, styleFor(body))
    if (paint) propagatedBodyColors.set(child, paint)
    const x = rect.x + borders[3] + padding[3]
    const y = rect.y + borders[0] + padding[0]
    const id = `node-${nodes.length}`
    add({ id, parentId, type: 'element', path: `${path}/viewport`, tag: 'iframe viewport',
      box: boxOf({ x, y, width, height }),
      style: { 'background-color': paint ?? rootStyle.backgroundColor, overflow: 'hidden' } })
    // Child rectangles are already relative to the live child viewport, including its scroll.
    const previousOffset = frameOffset
    frameOffset = { x: previousOffset.x + x, y: previousOffset.y + y }
    try {
      walk(body, id, `${path}/viewport/body`, depth + 2)
    } finally {
      frameOffset = previousOffset
    }
  }
  function walk(node, parentId, path, depth, background) {
    if (depth > 64) throw new Error('This page exceeds the 64-level import depth limit.')
    if (node.nodeType === Node.TEXT_NODE) {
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
      textLength += text.length
      if (textLength > 256000) throw new Error('This page contains too much text to import.')
      add({ id: `node-${nodes.length}`, parentId, type: 'text', path, tag: 'text', text,
        ...(singleLine ? { singleLine: true } : {}),
        // Range bounds end exactly at glyph ink. A fractional edge can make Skia rewrap
        // the final glyph; retain the CSS line's available width, rounded outwards.
        box: { ...boxOf(rect), width: Math.max(Math.ceil(rect.width) + 1,
          Math.ceil(parent.getBoundingClientRect().right - rect.left -
            parseFloat(parentStyle.paddingRight || '0') -
            parseFloat(parentStyle.borderRightWidth || '0'))) },
        style: textStyleOf(parentStyle) })
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const tag = node.tagName.toLowerCase()
    if (ignored.has(tag)) return
    const style = styleFor(node)
    if (style.display === 'none' || Number(style.opacity) === 0 ||
      clipsEntireBox(style.getPropertyValue('clip-path'))) return
    // The element's own box may still be painted, but its contents are skipped.
    const contentsHidden = style.getPropertyValue('content-visibility') === 'hidden'
    if (style.visibility !== 'visible') {
      const previousLength = nodes.length
      if (!contentsHidden) walkChildren(node, parentId, path, depth, false)
      if (nodes.length > previousLength && Number(style.zIndex) > 0) hiddenStackPaths.push(path)
      return
    }
    const rect = node.getBoundingClientRect()
    const frameDocument = tag === 'iframe' && !contentsHidden && rect.width > 0 && rect.height > 0
      ? readableFrameDocument(node) : null
    if (tag === 'iframe' && !contentsHidden && rect.width > 0 && rect.height > 0 && !frameDocument) {
      issue(path, 'Unsupported visible content: iframe. Only readable same-origin web pages are editable. Use Screenshot to capture its appearance.')
      return
    }
    if (rasterHomepage && node.ownerDocument === document && tag === 'figure' && typeof identifyImportRasterOwner === 'function' &&
      identifyImportRasterOwner(node)?.kind === 'image-comparison') {
      addRasterRegion(node, 'image-comparison', boxOf(rect), parentId, path, depth)
      return
    }
    if (unsupported.has(tag) || (tag.includes('-') && !node.shadowRoot)) {
      if (rect.width && rect.height) {
        const captureHint = tag.includes('-')
          ? ' Use Screenshot to capture its appearance.'
          : ''
        issue(path, `Unsupported visible content: ${tag}.${captureHint}`)
      }
      return
    }
    const svg = tag === 'svg' && !contentsHidden ? inlineSVG(node, style, rect) : null
    if (tag === 'svg' && !svg && !contentsHidden) {
      if (rect.width && rect.height) issue(path, 'Unsupported visible content: svg.')
      return
    }
    const videoScale = tag === 'video' ? measuredVideoScale(node, style, rect) : null
    const effects = tag === 'video' ? [...unsupportedEffects, 'translate', 'rotate', 'scale'] : unsupportedEffects
    for (const property of ['transform', ...effects]) {
      const value = style.getPropertyValue(property)
      if (property === 'transform' && (background || videoScale !== null)) continue
      if (value && value !== 'none') issue(path, `Unsupported ${property}: ${value.slice(0, 100)}.`)
    }
    const hasStackLevel = style.zIndex !== 'auto' && style.zIndex !== '0'
    const stackLevel = hasStackLevel ? rootPositionedStackLevel(node, style, rect) : 0
    if (style.mixBlendMode !== 'normal' || style.writingMode !== 'horizontal-tb' ||
      (!background && hasStackLevel && !stackLevel)) issue(path, 'Unsupported blending, writing mode or stacking order.')
    if (!supportedBorders(style))
      issue(path, 'Mixed border paints or unsupported border styles cannot be preserved yet.')
    if (!background && corners.some((corner) =>
      /%| /.test(style.getPropertyValue(`border-${corner}-radius`))))
      issue(path, 'Percentage or elliptical corner radii cannot be preserved yet.')
    if (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0)
      issue(path, 'CSS outlines cannot be preserved yet.')
    if (node.scrollTop || node.scrollLeft || style.overflowX !== style.overflowY)
      issue(path, 'Scrolled or independently clipped containers cannot be preserved yet.')
    if (tag === 'li' && style.listStyleType !== 'none') issue(path, 'Generated list markers are not supported yet.')
    const id = `node-${nodes.length}`
    const box = boxOf(rect)
    // A display:contents node has no box, but its rendered descendants still belong to the page.
    const hasBox = rect.width > 0 && rect.height > 0
    if (hasBox) {
      const measuredStyle = background?.style ?? styleOf(style)
      // The propagated paint belongs to the canvas and is painted only once.
      if (node === node.ownerDocument.body && propagatedBodyColors.has(node.ownerDocument))
        measuredStyle['background-color'] = transparentBackground
      if (videoScale !== null && videoScale !== 1) {
        for (const corner of corners) {
          const radius = `border-${corner}-radius`
          const length = pixels(measuredStyle[radius])
          if (Number.isFinite(length)) measuredStyle[radius] = `${length * videoScale}px`
        }
      }
      const layer = { id, parentId, type: 'element', path, tag, box, style: measuredStyle, ...(svg && { svg }) }
      add(layer)
      if (stackLevel) rootStackLevels.set(id, stackLevel)
      if ((tag === 'img' || tag === 'video') && !contentsHidden) imageSlots.push({ node, style, path, box, layer })
      const clipMargin = style.getPropertyValue('overflow-clip-margin')
      if (!contentsHidden && ['clip', 'hidden'].includes(style.overflow) &&
        (!clipMargin || clipMargin === '0px') && emptyEdges(style) && corners.every((corner) =>
          style.getPropertyValue(`border-${corner}-radius`) === '0px')) rectangularClips.add(node)
    }
    if (background) {
      if (depth >= 64) throw new Error('This page exceeds the 64-level import depth limit.')
      for (const disc of background.discs)
        add({ id: `node-${nodes.length}`, parentId: id, type: 'element', path: `${path}/${disc.tag}`, ...disc })
      return
    }
    if (tag === 'img' || tag === 'video' || svg || contentsHidden) return
    if (tag === 'iframe') {
      if (frameDocument) walkFrame(node, frameDocument, style, rect, id, path, depth)
      return
    }
    const gridCaptured = hasBox && node.ownerDocument === document && captureWorkbenchGrid(node, style)
    if (gridCaptured) addRasterRegion(node, 'workbench-grid', box, id, `${path}/::before`, depth + 1)
    const firstChild = nodes.length
    walkChildren(node, hasBox ? id : parentId, path, depth)
    addGenerated(node, style, rect, hasBox ? id : null, path, depth, firstChild, gridCaptured)
  }
  try {
    if (location.href !== expectedURL) throw new Error('The preview changed during extraction. Import again.')
    const picker = window.__openPenElementPicker
    const picked = dragToken ? picker?.draggedRoot(dragToken) : selected ? picker?.root() : null
    if (dragToken && (!picked || picked === document.body))
      throw new Error('The dragged element is no longer available. Try dragging it again.')
    if (selected && !picked) throw new Error('The element selection is no longer available. Select it again.')
    const selection = picked === document.body ? null : picked
    const root = selection ?? document.body
    const imageState = window[imageStateKey]
    if (imageState && phase === 'prepare') throw new Error('An editable import is already preparing images.')
    if (phase === 'status' || phase === 'finish') {
      if (imageState?.requestId !== requestId) throw new Error('The image preparation expired. Import again.')
      if (phase === 'finish') delete window[imageStateKey]
      if (imageState.root !== root || !root?.isConnected ||
        [...imageState.frames].some(([frame, child]) => frame.contentDocument !== child ||
          !containsComposedNode(root, frame)) ||
        imageState.images.some((image) => !containsComposedNode(root, image)) ||
        [...imageState.posters.keys()].some((video) => !containsComposedNode(root, video)))
        throw new Error('The page or selection changed during image preparation. Import again.')
      if (phase === 'status') return {
        requestId, url: location.href, pendingImages: imageState.images.some((image) => !image.complete) ||
          [...imageState.posters.values()].some(({ image }) => !image.complete)
      }
    }
    const owner = root?.ownerDocument
    if (document.readyState !== 'complete' || document.fonts.status !== 'loaded' ||
      owner?.readyState !== 'complete' || owner.fonts.status !== 'loaded')
      throw new Error('Wait for the page to finish loading.')
    const rect = root.getBoundingClientRect()
    if (selection) origin = { x: rect.x + scrollX, y: rect.y + scrollY }
    const width = selection ? Math.ceil(rect.width) : Math.max(innerWidth, document.documentElement.scrollWidth, document.body.scrollWidth)
    const height = selection ? Math.ceil(rect.height) : Math.max(innerHeight, document.documentElement.scrollHeight, document.body.scrollHeight)
    if (width < 1 || height < 1) throw new Error('The selected element has no visible bounds.')
    if (width > 32768 || height > 32768) throw new Error('This page exceeds the 32768-pixel import dimensions.')
    const rootStyle = styleFor(document.documentElement)
    const propagatedBodyColor = selection ? null : bodyCanvasColor(rootStyle, root, styleFor(root))
    if (propagatedBodyColor) propagatedBodyColors.set(document, propagatedBodyColor)
    walk(root, null, root.tagName.toLowerCase(), 0)
    if (phase === 'prepare') {
      const images = []
      const posters = new Map()
      for (const { node, layer } of imageSlots) {
        if (layer.tag === 'img') {
          if (!node.complete && node.loading === 'lazy') images.push(node)
        } else {
          const url = videoPosterURL(node)
          if (url) {
            const image = new Image()
            image.src = url
            posters.set(node, { url, image })
          }
        }
      }
      if (images.length || posters.size) {
        const state = { requestId, root, images, posters, frames: observedFrames }
        window[imageStateKey] = state
        setTimeout(() => {
          if (window[imageStateKey] === state) delete window[imageStateKey]
        }, 8000)
        for (const image of images) {
          // Switching to eager resumes the browser's existing image request, including srcset.
          // Restore the original attribute before layout or any other page script can run.
          const loading = image.getAttribute('loading')
          image.loading = 'eager'
          image.setAttribute('loading', loading)
        }
        return { requestId, url: location.href, pendingImages: true }
      }
    }
    for (const { node, style, path, box, layer } of imageSlots) {
      const poster = phase === 'finish' ? imageState.posters.get(node) : undefined
      layer.image = layer.tag === 'video' ? videoBytes(node, poster, style, path, box) : imageBytes(node, style, path, box)
    }
    const background = propagatedBodyColor ?? rootStyle.backgroundColor
    const orderedNodes = paintOrderedNodes()
    const manifest = {}
    if (rasterRegions.size && !diagnostics.length) {
      const registry = { requestId, regions: rasterRegions }
      window[rasterRegistryKey] = registry
      setTimeout(() => {
        if (window[rasterRegistryKey] === registry) delete window[rasterRegistryKey]
      }, 30000)
      manifest.rasterRegions = [...rasterRegions].map(([nodeId, region]) => ({ nodeId, kind: region.kind }))
    }
    const title = dragToken && selection
      ? selection.getAttribute('aria-label')?.trim() || selection.id || selection.tagName.toLowerCase()
      : document.title
    return { version: 1, requestId, url: location.href, title: title.slice(0, 256),
      width, height, viewportWidth: innerWidth, viewportHeight: innerHeight,
      background: selection ? transparentBackground : background === transparentBackground ? 'rgb(255, 255, 255)' : background,
      nodes: orderedNodes, diagnostics, ...manifest }
  } catch (error) {
    return { requestId, error: error instanceof Error ? error.message : 'Page extraction failed.' }
  }
}
