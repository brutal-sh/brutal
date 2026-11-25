// Fixed native operation. The picker can target an existing element; callers supply no page script or selector.
function extractPage(requestId, selected = false, phase = 'extract', expectedURL = location.href) {
  const imageStateKey = '__openPenImportImages'
  const imageSlots = []
  let origin = { x: 0, y: 0 }
  const diagnostics = []
  const nodes = []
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
  const unsupported = new Set(['svg', 'canvas', 'video', 'audio', 'iframe', 'object', 'embed',
    'input', 'textarea', 'select', 'math'])
  const ignored = new Set(['script', 'style', 'link', 'meta', 'head', 'template', 'noscript'])
  const issue = (path, message) => {
    if (diagnostics.length < 100) diagnostics.push({ path, message })
  }
  const boxOf = (rect) => ({ x: rect.x + scrollX - origin.x, y: rect.y + scrollY - origin.y,
    width: rect.width, height: rect.height })
  const styleOf = (style) => Object.fromEntries(properties.map((key) => [key, style.getPropertyValue(key)]))
  function add(node) {
    if (nodes.length >= 5000) throw new Error('This page exceeds the 5000-node import limit.')
    nodes.push(node)
  }
  function imageBytes(element, style, path, box) {
    if (!element.complete || !element.naturalWidth || !element.naturalHeight) {
      issue(path, 'The image is not loaded. Wait for loading and import again.')
      return undefined
    }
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
      const naturalWidth = element.naturalWidth
      const naturalHeight = element.naturalHeight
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
      context.drawImage(element, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight)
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
    return getComputedStyle(element, '::details-content').getPropertyValue('content-visibility') === 'hidden'
  }
  function walkChildren(element, parentId, path, depth, includeText = true) {
    const children = Array.from(includeText ? element.childNodes : element.children)
    const walkChild = (child, index) => walk(child, parentId,
      `${path}/${child.nodeType === Node.TEXT_NODE ? 'text()' : child.nodeName.toLowerCase()}[${index}]`, depth + 1)
    if (hidesDisclosureBody(element)) {
      const first = children.findIndex((child) => child.localName === 'summary')
      if (first >= 0) walkChild(children[first], first)
      else if (includeText) issue(path, 'The browser-generated disclosure summary is not supported yet.')
      return
    }
    children.forEach(walkChild)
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
  function pseudoBox(style, owner, rect) {
    const edge = (css, prefix, suffix = '') => sides.map((side) =>
      pixels(css.getPropertyValue(`${prefix}-${side}${suffix}`)))
    const [topBorder, rightBorder, bottomBorder, leftBorder] = edge(owner, 'border', '-width')
    const border = edge(style, 'border', '-width')
    const padding = edge(style, 'padding')
    const [mt, mr, mb, ml] = edge(style, 'margin')
    const horizontal = border[1] + border[3] + padding[1] + padding[3]
    const vertical = border[0] + border[2] + padding[0] + padding[2]
    const cssWidth = pixels(style.width)
    const cssHeight = pixels(style.height)
    const width = style.boxSizing === 'border-box' ? Math.max(cssWidth, horizontal) : cssWidth + horizontal
    const height = style.boxSizing === 'border-box' ? Math.max(cssHeight, vertical) : cssHeight + vertical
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
    if (x < 0 || y < 0 || width < 0 || height < 0 ||
      x + width > rect.width + 1 / 64 || y + height > rect.height + 1 / 64) return null
    return boxOf({ x: rect.x + x, y: rect.y + y, width, height })
  }
  function pseudoShape(style, owner, rect) {
    // Empty, positioned boxes have no inline text metrics or intrinsic image size to reconstruct.
    if (style.content !== '""' || style.position !== 'absolute' || style.display !== 'block' ||
      !['relative', 'absolute'].includes(owner.position) || owner.display === 'inline' ||
      !['visible', 'hidden', 'clip'].includes(owner.overflowX) ||
      !['visible', 'hidden', 'clip'].includes(owner.overflowY) ||
      owner.direction !== 'ltr' || style.direction !== 'ltr' ||
      style.mixBlendMode !== 'normal' || style.writingMode !== 'horizontal-tb' ||
      !['auto', '0'].includes(style.zIndex) || style.backgroundClip !== 'border-box' ||
      style.boxShadow !== 'none' || style.outlineStyle !== 'none' ||
      !supportedBorders(style) ||
      [...unsupportedEffects, 'translate', 'rotate', 'scale'].some((property) => {
        const value = style.getPropertyValue(property)
        return value && value !== 'none'
      })) return null
    const box = pseudoBox(style, owner, rect)
    if (!box) return null
    const computed = styleOf(style)
    const radii = corners.map((corner) => {
      const property = `border-${corner}-radius`
      const radius = computed[property]
      const px = box.width === box.height && /^\d+(?:\.\d+)?%$/.test(radius)
        ? box.width * parseFloat(radius) / 100
        : pixels(radius)
      computed[property] = `${px}px`
      return px
    })
    if (!radii.every(Number.isFinite) || radii[0] + radii[1] > box.width || radii[2] + radii[3] > box.width ||
      radii[0] + radii[3] > box.height || radii[1] + radii[2] > box.height) return null
    if (radii.every((radius) => radius === radii[0])) computed['border-radius'] = `${radii[0]}px`
    return { box, style: computed }
  }
  function addGenerated(node, owner, rect, id, path, depth, firstChild) {
    const childEnd = nodes.length
    for (const pseudo of ['::before', '::after']) {
      const generated = getComputedStyle(node, pseudo)
      if (!generated.content || generated.content === 'none' || generated.content === 'normal' ||
        generated.display === 'none' || generated.visibility !== 'visible' || Number(generated.opacity) === 0 ||
        clipsEntireBox(generated.getPropertyValue('clip-path'))) continue
      const shape = id && node.getClientRects().length === 1 && pseudoShape(generated, owner, rect)
      // Positioned ::before can paint on either side of DOM descendants depending on their own
      // stacking contexts. If they overlap, retain the refusal until their ordering is supported.
      const overlapsChild = shape && pseudo === '::before' &&
        nodes.slice(firstChild, childEnd).some(({ box: child }) =>
          shape.box.x < child.x + child.width && shape.box.x + shape.box.width > child.x &&
          shape.box.y < child.y + child.height && shape.box.y + shape.box.height > child.y)
      if (!shape || overlapsChild) {
        issue(path, `Generated ${pseudo} content is not supported yet.`)
        continue
      }
      if (shape.box.width && shape.box.height) {
        if (depth >= 64) throw new Error('This page exceeds the 64-level import depth limit.')
        add({ id: `node-${nodes.length}`, parentId: id, type: 'element', path: `${path}/${pseudo}`, tag: pseudo, ...shape })
      }
    }
  }
  function walk(node, parentId, path, depth) {
    if (depth > 64) throw new Error('This page exceeds the 64-level import depth limit.')
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? ''
      if (!text.trim()) return
      const parent = node.parentElement
      if (!parent) return
      const range = document.createRange()
      range.selectNodeContents(node)
      const rect = range.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      textLength += text.length
      if (textLength > 256000) throw new Error('This page contains too much text to import.')
      add({ id: `node-${nodes.length}`, parentId, type: 'text', path, tag: 'text', text,
        // Range bounds end exactly at glyph ink. A fractional edge can make Skia rewrap
        // the final glyph; retain the CSS line's available width, rounded outwards.
        box: { ...boxOf(rect), width: Math.max(Math.ceil(rect.width) + 1,
          Math.ceil(parent.getBoundingClientRect().right - rect.left -
            parseFloat(getComputedStyle(parent).paddingRight || '0') -
            parseFloat(getComputedStyle(parent).borderRightWidth || '0'))) },
        style: styleOf(getComputedStyle(parent)) })
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const tag = node.tagName.toLowerCase()
    if (ignored.has(tag)) return
    const style = getComputedStyle(node)
    if (style.display === 'none' || Number(style.opacity) === 0 ||
      clipsEntireBox(style.getPropertyValue('clip-path'))) return
    // The element's own box may still be painted, but its contents are skipped.
    const contentsHidden = style.getPropertyValue('content-visibility') === 'hidden'
    if (style.visibility !== 'visible') {
      if (!contentsHidden) walkChildren(node, parentId, path, depth, false)
      return
    }
    const rect = node.getBoundingClientRect()
    if (unsupported.has(tag) || node.shadowRoot || tag.includes('-')) {
      if (rect.width && rect.height) issue(path, `Unsupported visible content: ${tag}.`)
      return
    }
    for (const property of ['transform', ...unsupportedEffects]) {
      const value = style.getPropertyValue(property)
      if (value && value !== 'none') issue(path, `Unsupported ${property}: ${value.slice(0, 100)}.`)
    }
    if (style.mixBlendMode !== 'normal' || style.writingMode !== 'horizontal-tb' ||
      (style.zIndex !== 'auto' && style.zIndex !== '0')) issue(path, 'Unsupported blending, writing mode or stacking order.')
    if (!supportedBorders(style))
      issue(path, 'Mixed border paints or unsupported border styles cannot be preserved yet.')
    if (corners.some((corner) =>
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
      const layer = { id, parentId, type: 'element', path, tag, box, style: styleOf(style) }
      add(layer)
      if (tag === 'img' && !contentsHidden) imageSlots.push({ node, style, path, box, layer })
    }
    if (tag === 'img' || contentsHidden) return
    const firstChild = nodes.length
    walkChildren(node, hasBox ? id : parentId, path, depth)
    addGenerated(node, style, rect, hasBox ? id : null, path, depth, firstChild)
  }
  try {
    if (location.href !== expectedURL) throw new Error('The preview changed during extraction. Import again.')
    const picked = selected ? window.__openPenElementPicker?.root() : null
    if (selected && !picked) throw new Error('The element selection is no longer available. Select it again.')
    const selection = picked === document.body ? null : picked
    const root = selection ?? document.body
    const imageState = window[imageStateKey]
    if (imageState && phase === 'prepare') throw new Error('An editable import is already preparing images.')
    if (phase === 'status' || phase === 'finish') {
      if (imageState?.requestId !== requestId) throw new Error('The image preparation expired. Import again.')
      if (phase === 'finish') delete window[imageStateKey]
      if (imageState.root !== root || !root?.isConnected || imageState.images.some((image) => !root.contains(image)))
        throw new Error('The page or selection changed during image preparation. Import again.')
      if (phase === 'status') return {
        requestId, url: location.href, pendingImages: imageState.images.some((image) => !image.complete)
      }
    }
    if (document.readyState !== 'complete' || document.fonts.status !== 'loaded' || !root) throw new Error('Wait for the page to finish loading.')
    const rect = root.getBoundingClientRect()
    if (selection) origin = { x: rect.x + scrollX, y: rect.y + scrollY }
    const width = selection ? Math.ceil(rect.width) : Math.max(innerWidth, document.documentElement.scrollWidth, document.body.scrollWidth)
    const height = selection ? Math.ceil(rect.height) : Math.max(innerHeight, document.documentElement.scrollHeight, document.body.scrollHeight)
    if (width < 1 || height < 1) throw new Error('The selected element has no visible bounds.')
    if (width > 32768 || height > 32768) throw new Error('This page exceeds the 32768-pixel import dimensions.')
    walk(root, null, root.tagName.toLowerCase(), 0)
    if (phase === 'prepare') {
      const images = imageSlots.map(({ node }) => node).filter((image) => !image.complete && image.loading === 'lazy')
      if (images.length) {
        const state = { requestId, root, images }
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
    for (const { node, style, path, box, layer } of imageSlots) layer.image = imageBytes(node, style, path, box)
    const background = getComputedStyle(document.documentElement).backgroundColor
    return { version: 1, requestId, url: location.href, title: document.title.slice(0, 256),
      width, height, viewportWidth: innerWidth, viewportHeight: innerHeight,
      background: selection ? 'rgba(0, 0, 0, 0)' : background === 'rgba(0, 0, 0, 0)' ? 'rgb(255, 255, 255)' : background,
      nodes, diagnostics }
  } catch (error) {
    return { requestId, error: error instanceof Error ? error.message : 'Page extraction failed.' }
  }
}
