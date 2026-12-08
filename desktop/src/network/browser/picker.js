// Own page-side picker. It has no app IPC, filesystem or network access.
function controlPicker(command, layoutGaps) {
  const key = '__openPenElementPicker'
  let picker = window[key]
  if (command.action === 'start' && !picker) {
    const host = document.createElement('div')
    host.setAttribute('data-open-pen-picker', '')
    host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647'
    const shadow = host.attachShadow({ mode: 'closed' })
    const boxModel = document.createElement('div')
    boxModel.setAttribute('aria-hidden', 'true')
    boxModel.style.cssText = 'position:absolute;overflow:hidden;pointer-events:none;display:none'
    const band = color => {
      const element = document.createElement('div')
      element.style.cssText = `position:absolute;box-sizing:border-box;border-style:solid;border-color:${color}`
      boxModel.append(element)
      return element
    }
    const marginBand = band('rgba(245,158,11,.34)')
    const borderBand = band('rgba(167,139,250,.48)')
    const paddingBand = band('rgba(45,212,191,.35)')
    paddingBand.style.background = 'rgba(61,153,255,.16) padding-box'
    const layoutBands = []
    const sideNames = ['top', 'right', 'bottom', 'left']
    const badgeHeight = 14
    const paddingBadges = sideNames.map(() => {
      const badge = document.createElement('span')
      badge.style.cssText = `position:absolute;box-sizing:border-box;display:none;height:${badgeHeight}px;transform:translate(-50%,-50%);border-radius:3px;background:#153e37;color:#f2fffc;text-align:center;white-space:nowrap;font:10px/${badgeHeight}px ui-monospace,monospace`
      boxModel.append(badge)
      return badge
    })
    const outline = document.createElement('div')
    outline.style.cssText = 'position:absolute;display:none;box-sizing:border-box;pointer-events:none;background:rgba(61,153,255,.1);outline:1px solid #3D99FF;outline-offset:-1px'
    const label = document.createElement('div')
    label.style.cssText = 'position:absolute;box-sizing:border-box;width:max-content;overflow-wrap:anywhere;border-radius:4px;padding:2px 5px;background:#245caa;color:white;font:11px/14px Inter,system-ui,sans-serif'
    const labelTitle = document.createElement('div')
    const labelPadding = document.createElement('div')
    const labelLayout = document.createElement('div')
    label.append(labelTitle, labelPadding, labelLayout)
    outline.append(label)
    shadow.append(boxModel, outline)
    document.documentElement.append(host)
    const documents = new Map()
    let picking = true
    let selected = null
    let hovered = null
    let suspended = false
    let action = null
    let rememberedChild = null
    let dragScope = null
    let dragElement = null
    let dragAttribute = null
    let dragged = null
    let pickedForDrag = null
    let drop = null
    const properties = [
      'display', 'position', 'top', 'right', 'bottom', 'left', 'z-index', 'flex-direction',
      'justify-content', 'align-items', 'gap', 'background-color', 'background-image',
      'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
      'border-top-style', 'border-top-color', 'border-top-left-radius', 'border-top-right-radius',
      'border-bottom-right-radius', 'border-bottom-left-radius', 'padding-top', 'padding-right',
      'padding-bottom', 'padding-left', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
      'font-family', 'color', 'font-size', 'font-weight', 'line-height', 'letter-spacing',
      'opacity', 'box-shadow'
    ]
    const tag = element => element.tagName.toLowerCase()
    const eventElement = event => event.composedPath()[0]
    function readableFrameDocument(frame) {
      const child = frame?.contentDocument
      if (!child?.defaultView || child.documentElement?.localName !== 'html' ||
        child.documentElement.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
        child.body?.localName !== 'body') return null
      const url = new URL(child.URL)
      return ['http:', 'https:'].includes(url.protocol) && url.origin === location.origin ? child : null
    }
    function owningFrame(owner) {
      if (owner === document) return null
      const frame = owner?.defaultView?.frameElement
      return frame?.isConnected && readableFrameDocument(frame) === owner ? frame : null
    }
    function intersect(a, b) {
      const x = Math.max(a.x, b.x)
      const y = Math.max(a.y, b.y)
      const right = Math.min(a.x + a.width, b.x + b.width)
      const bottom = Math.min(a.y + a.height, b.y + b.height)
      return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) }
    }
    function hasUnscaledGeometry(style) {
      return ['', '1', 'normal'].includes(style.getPropertyValue('zoom')) &&
        ['transform', 'translate', 'rotate', 'scale', 'perspective'].every(property => {
          const value = style.getPropertyValue(property)
          return !value || value === 'none'
        })
    }
    function viewport(owner, depth = 0) {
      if (owner === document) return { x: 0, y: 0, clip: null }
      if (depth >= 64) return null
      const frame = owningFrame(owner)
      if (!frame) return null
      const parent = viewport(frame.ownerDocument, depth + 1)
      if (!parent) return null
      const view = frame.ownerDocument.defaultView
      for (let ancestor = frame; ancestor; ancestor = composedParent(ancestor)) {
        if (!hasUnscaledGeometry(view.getComputedStyle(ancestor))) return null
      }
      const rect = frame.getBoundingClientRect()
      const style = view.getComputedStyle(frame)
      const x = parent.x + rect.x + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft)
      const y = parent.y + rect.y + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop)
      const bounds = { x, y, width: owner.defaultView.innerWidth, height: owner.defaultView.innerHeight }
      return { x, y, clip: parent.clip ? intersect(bounds, parent.clip) : bounds }
    }
    function projectedBox(element) {
      const view = viewport(element.ownerDocument)
      if (!view) return null
      const { x, y, width, height } = element.getBoundingClientRect()
      const bounds = { x: x + view.x, y: y + view.y, width, height }
      return { bounds, clip: view.clip, visible: view.clip ? intersect(bounds, view.clip) : bounds }
    }
    function pickBounds(element) {
      return projectedBox(element)?.visible ?? null
    }
    const valid = element => element?.nodeType === Node.ELEMENT_NODE && element.isConnected &&
      element !== host && !host.contains(element) &&
      !['html', 'head', 'script', 'style', 'link', 'meta'].includes(tag(element)) &&
      !!viewport(element.ownerDocument)
    const isShadowSlot = element => {
      const view = element?.ownerDocument?.defaultView
      return !!view && element instanceof view.HTMLSlotElement &&
        element.getRootNode() instanceof view.ShadowRoot
    }
    function composedParent(element) {
      const parent = element.parentNode
      const view = element.ownerDocument.defaultView
      return element.assignedSlot ??
        (view && parent instanceof view.ShadowRoot ? parent.host : element.parentElement)
    }
    function pickerParent(element) {
      let parent = composedParent(element)
      while (isShadowSlot(parent)) parent = composedParent(parent)
      return parent && tag(parent) === 'html' ? owningFrame(element.ownerDocument) ?? parent : parent
    }
    function pickerChildren(element) {
      if (tag(element) === 'iframe') {
        const body = readableFrameDocument(element)?.body
        return valid(body) ? [body] : []
      }
      const assigned = isShadowSlot(element) ? element.assignedNodes() : []
      const children = assigned.length ? assigned : (element.shadowRoot ?? element).children
      return Array.from(children)
        .flatMap(child => isShadowSlot(child) ? pickerChildren(child) : [child])
        .filter(valid)
    }
    function ancestors(target = selected) {
      const path = []
      for (let element = target; element && path.length < 64; element = pickerParent(element)) {
        if (tag(element) === 'html') break
        path.unshift(element)
      }
      return path
    }
    function documentSelector(target) {
      const root = target.ownerDocument.documentElement
      const segments = []
      for (let element = target; element !== root; element = element.parentElement) {
        if (!element || segments.length >= 64) return null
        let index = 1
        for (let sibling = element.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
          index++
        }
        segments.unshift(`${CSS.escape(element.localName)}:nth-child(${index})`)
      }
      const selector = [':root', ...segments].join(' > ')
      return selector.length <= 2048 ? selector : null
    }
    function selectionContext(target) {
      const selector = documentSelector(target)
      if (!selector) return null
      const frameSelectors = []
      for (let owner = target.ownerDocument; owner !== document;) {
        const frame = owningFrame(owner)
        if (!frame) return null
        const frameSelector = documentSelector(frame)
        if (!frameSelector) return null
        frameSelectors.unshift(frameSelector)
        owner = frame.ownerDocument
      }
      return frameSelectors.length ? { selector, frameSelectors } : { selector }
    }
    function boxSides(style, property, suffix = '') {
      return sideNames.map(side => {
        const value = style.getPropertyValue(`${property}-${side}${suffix}`)
        return value.endsWith('px') ? Math.max(0, parseFloat(value) || 0) : 0
      })
    }
    function insetBox(box, [top, right, bottom, left]) {
      return {
        x: box.x + left, y: box.y + top,
        width: Math.max(0, box.width - left - right),
        height: Math.max(0, box.height - top - bottom)
      }
    }
    function placeBand(element, box, clip) {
      Object.assign(element.style, {
        left: `${box.x - clip.x}px`, top: `${box.y - clip.y}px`,
        width: `${box.width}px`, height: `${box.height}px`
      })
    }
    function paintBand(element, box, sides, clip) {
      placeBand(element, box, clip)
      element.style.borderWidth = sides.map(size => `${size}px`).join(' ')
    }
    function drawLayoutBands(regions, clip) {
      for (const [index, box] of regions.entries()) {
        if (!layoutBands[index]) {
          const element = document.createElement('div')
          element.style.cssText = 'position:absolute;background:repeating-linear-gradient(135deg,rgba(244,114,182,.47) 0 2px,rgba(244,114,182,.22) 2px 6px)'
          boxModel.append(element)
          layoutBands.push(element)
        }
        const element = layoutBands[index]
        element.style.display = 'block'
        placeBand(element, box, clip)
      }
      for (const element of layoutBands.slice(regions.length)) element.style.display = 'none'
    }
    const measurement = value => String(Number(value.toFixed(2)))
    function drawPaddingBadges(box, padding, clip, avoidTop) {
      const [top, right, bottom, left] = padding
      const middleHeight = Math.max(0, box.height - top - bottom)
      const regions = [
        { x: box.x, y: box.y, width: box.width, height: top },
        { x: box.x + box.width - right, y: box.y + top, width: right, height: middleHeight },
        { x: box.x, y: box.y + box.height - bottom, width: box.width, height: bottom },
        { x: box.x, y: box.y + top, width: left, height: middleHeight }
      ]
      let allFit = true
      for (const [index, badge] of paddingBadges.entries()) {
        const value = padding[index]
        const text = measurement(value)
        const width = text.length * 7 + 6
        const region = intersect(regions[index], clip)
        const fits = !avoidTop && region.width >= width + 2 && region.height >= badgeHeight + 2
        badge.style.display = value > 0 && fits ? 'block' : 'none'
        if (value <= 0) continue
        if (!fits) { allFit = false; continue }
        badge.textContent = text
        Object.assign(badge.style, {
          left: `${region.x - clip.x + region.width / 2}px`,
          top: `${region.y - clip.y + region.height / 2}px`, width: `${width}px`
        })
      }
      return allFit
    }
    function drawBoxModel(target, bounds, clip, visibleTop) {
      boxModel.style.display = 'none'
      if (!(target instanceof target.ownerDocument.defaultView.HTMLElement) ||
        target.getClientRects().length !== 1) return null
      const view = target.ownerDocument.defaultView
      const style = view.getComputedStyle(target)
      if (style.display === 'inline') return null
      for (let ancestor = target; ancestor; ancestor = composedParent(ancestor)) {
        if (!hasUnscaledGeometry(ancestor === target ? style : view.getComputedStyle(ancestor))) return null
      }
      const margin = boxSides(style, 'margin')
      const border = boxSides(style, 'border', '-width')
      const padding = boxSides(style, 'padding')
      const windowBounds = { x: 0, y: 0, width: innerWidth, height: innerHeight }
      const viewportBounds = clip ? intersect(clip, windowBounds) : windowBounds
      const paddingBox = insetBox(bounds, border)
      paintBand(marginBand, insetBox(bounds, margin.map(size => -size)), margin, viewportBounds)
      paintBand(borderBand, bounds, border, viewportBounds)
      paintBand(paddingBand, paddingBox, padding, viewportBounds)
      const layout = layoutGaps(target, style, bounds, hasUnscaledGeometry)
      drawLayoutBands(layout.regions, viewportBounds)
      const labelInside = visibleTop < (layout.summary ? 60 : 34)
      const allBadgesFit = drawPaddingBadges(paddingBox, padding, viewportBounds, labelInside)
      Object.assign(boxModel.style, {
        left: `${viewportBounds.x}px`, top: `${viewportBounds.y}px`,
        width: `${viewportBounds.width}px`, height: `${viewportBounds.height}px`, display: 'block'
      })
      return {
        labelInside, layout: layout.summary,
        summary: allBadgesFit ? '' : `Padding ${padding.map(measurement).join(' / ')} px`
      }
    }
    function draw() {
      const picked = dragScope ? pickedForDrag : selected
      const target = hovered?.isConnected ? hovered : picked?.isConnected ? picked : null
      const cursorStyle = suspended ? '' : dragScope ? 'html,html *{cursor:grab!important}' :
        picking ? 'html,html *{cursor:crosshair!important}' : ''
      for (const { cursor } of documents.values()) {
        if (cursor.textContent !== cursorStyle) cursor.textContent = cursorStyle
      }
      host.style.display = suspended ? 'none' : 'block'
      const geometry = target && projectedBox(target)
      const rect = geometry?.visible
      if (!rect?.width || !rect.height) {
        boxModel.style.display = 'none'
        outline.style.display = 'none'
        return
      }
      const box = drawBoxModel(target, geometry.bounds, geometry.clip, rect.y)
      const labelInside = box?.labelInside ?? rect.y < 34
      Object.assign(outline.style, {
        display: 'block', left: `${rect.x}px`, top: `${rect.y}px`,
        width: `${rect.width}px`, height: `${rect.height}px`,
        backgroundColor: box ? 'transparent' : 'rgba(61,153,255,.1)',
        outlineWidth: target === picked ? '1px' : '2px'
      })
      const dimensions = `${Math.round(geometry.bounds.width)} × ${Math.round(geometry.bounds.height)}`
      const labelWidth = Math.min(innerWidth, box?.layout ? 240 : box?.summary ? 198 : 144)
      labelTitle.textContent = `${tag(target)} · ${dimensions}`
      labelPadding.textContent = box?.summary ?? ''
      labelLayout.textContent = box?.layout ?? ''
      Object.assign(label.style, {
        left: `${Math.min(Math.max(0, rect.x), innerWidth - labelWidth) - rect.x}px`,
        maxWidth: `${labelWidth}px`,
        bottom: labelInside ? 'auto' : '100%',
        top: labelInside ? `${Math.max(0, -rect.y)}px` : 'auto'
      })
    }
    function select(element) {
      if (!valid(element)) return
      selected = element
      hovered = null
      picking = false
      draw()
    }
    const move = event => {
      if (suspended || (!picking && !selected)) return
      const target = eventElement(event)
      hovered = valid(target) ? target : null
      draw()
    }
    const leave = () => { hovered = null; draw() }
    function releaseDraggable() {
      if (!dragElement) return
      if (dragAttribute === null) dragElement.removeAttribute('draggable')
      else dragElement.setAttribute('draggable', dragAttribute)
      dragElement = null
      dragAttribute = null
    }
    const pointerDown = event => {
      if (!dragScope || dragScope.url !== location.href || suspended ||
        !event.isTrusted || event.button !== 0) return
      releaseDraggable()
      dragged = null
      drop = null
      const element = eventElement(event)
      const target = valid(element) ? element.closest('svg') ?? element : null
      if (!valid(target) || target === target.ownerDocument.body) return
      // HTML elements have native drag behavior. Use the SVG's HTML parent only as the handle.
      const { HTMLElement } = target.ownerDocument.defaultView
      const handle = target instanceof HTMLElement ? target : target.parentElement
      if (!(handle instanceof HTMLElement)) return
      dragElement = handle
      dragAttribute = handle.getAttribute('draggable')
      handle.setAttribute('draggable', 'true')
      dragged = { target, started: false }
    }
    const dragStart = event => {
      if (!dragScope || suspended || !event.isTrusted || !dragged ||
        eventElement(event) !== dragElement || !event.dataTransfer) return
      event.stopImmediatePropagation()
      event.dataTransfer.clearData()
      // WebKit exposes plain text to the other view. Only the gesture identifier crosses.
      event.dataTransfer.setData('text/plain', `brutal-element:${dragScope.token}`)
      event.dataTransfer.effectAllowed = 'copy'
      dragged.started = true
    }
    const dragEnd = event => {
      if (!dragScope || !event.isTrusted || !dragged?.started) return
      // WebKit can deliver a pointer release outside the browser after Escape cancels the drag.
      if (event.dataTransfer?.dropEffect !== 'copy') {
        picker.stop()
        return
      }
      const source = viewport(dragged.target.ownerDocument)
      if (!suspended && source) {
        const x = event.clientX + source.x
        const y = event.clientY + source.y
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight)
          drop = { x, y, viewportWidth: innerWidth, viewportHeight: innerHeight }
      }
      releaseDraggable()
    }
    const click = event => {
      const target = eventElement(event)
      if (suspended || (!picking && !selected) || !valid(target)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!dragScope) select(target)
      else if (event.isTrusted && event.button === 0 && dragged) {
        pickedForDrag = dragged.target
        hovered = null
        draw()
      }
    }
    const keydown = event => {
      if (suspended || (!picking && !selected)) return
      if (command.keyboardExit && event.key === 'Tab' && event.isTrusted && !dragScope &&
          !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault()
        event.stopImmediatePropagation()
        hovered = null
        action = !event.shiftKey && valid(selected) ? 'focus-styles' : 'focus-picker'
        draw()
        return
      }
      const keys = ['Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter']
      if (!keys.includes(event.key) || event.altKey) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.key === 'Escape') {
        releaseDraggable()
        dragScope = null; dragged = null; drop = null
        picking = false; selected = null; hovered = null; action = null; draw(); return
      }
      if (dragScope) return
      if (!valid(selected)) {
        if (event.key === 'ArrowDown') select(document.body)
        return
      }
      if (event.key === 'Enter') { action = event.metaKey || event.ctrlKey ? 'capture' : 'import'; return }
      const parent = pickerParent(selected)
      if (event.key === 'ArrowUp' && valid(parent)) {
        rememberedChild = selected
        select(parent)
      } else if (event.key === 'ArrowDown') {
        const children = pickerChildren(selected)
        select(children.includes(rememberedChild) ? rememberedChild : children[0])
      } else if (parent) {
        const siblings = pickerChildren(parent)
        const index = siblings.indexOf(selected)
        if (index >= 0) select(siblings[index + (event.key === 'ArrowLeft' ? -1 : 1)])
      }
    }
    const handlers = [
      ['pointermove', move], ['mouseleave', leave], ['click', click], ['keydown', keydown],
      ['pointerdown', pointerDown], ['pointerup', releaseDraggable], ['dragstart', dragStart],
      ['dragend', dragEnd], ['scroll', draw], ['resize', draw]
    ]
    function containsFrame(node) {
      return node.nodeType === Node.ELEMENT_NODE &&
        (node.localName === 'iframe' || !!node.querySelector('iframe'))
    }
    function attachDocument(owner) {
      const view = owner.defaultView
      const cursor = owner.createElement('style')
      owner.documentElement.append(cursor)
      for (const [type, handler] of handlers) view.addEventListener(type, handler, true)
      const observer = new MutationObserver(records => {
        if (records.some(({ addedNodes, removedNodes }) =>
          Array.from(addedNodes).some(containsFrame) || Array.from(removedNodes).some(containsFrame)))
          syncDocuments()
      })
      observer.observe(owner.documentElement, { childList: true, subtree: true })
      const binding = { view, cursor, observer, frames: new Set() }
      documents.set(owner, binding)
      return binding
    }
    function detachDocument(owner) {
      const binding = documents.get(owner)
      for (const [type, handler] of handlers) binding.view.removeEventListener(type, handler, true)
      for (const frame of binding.frames) frame.removeEventListener('load', syncDocuments)
      binding.observer.disconnect()
      binding.cursor.remove()
      documents.delete(owner)
    }
    function connectsToPreview(owner) {
      for (let depth = 0; owner && depth < 64; depth++) {
        if (owner === document) return true
        owner = owningFrame(owner)?.ownerDocument
      }
      return false
    }
    function pruneDocuments() {
      for (const owner of documents.keys()) {
        if (!connectsToPreview(owner)) detachDocument(owner)
      }
    }
    function syncDocuments() {
      pruneDocuments()
      function visit(owner, depth) {
        if (depth >= 64) return
        const binding = documents.get(owner) ?? attachDocument(owner)
        const frames = new Set(owner.querySelectorAll('iframe'))
        for (const frame of binding.frames) {
          if (!frames.has(frame)) frame.removeEventListener('load', syncDocuments)
        }
        for (const frame of frames) {
          if (!binding.frames.has(frame)) frame.addEventListener('load', syncDocuments)
          const child = readableFrameDocument(frame)
          if (child) visit(child, depth + 1)
        }
        binding.frames = frames
      }
      visit(document, 0)
      draw()
    }
    picker = {
      start(token) {
        releaseDraggable()
        dragged = null
        pickedForDrag = null
        drop = null
        dragScope = token ? { token, url: location.href } : null
        picking = true; hovered = null; action = null; syncDocuments()
      },
      draggedRoot(token) {
        return dragScope?.token === token && dragScope.url === location.href &&
          dragged?.started && valid(dragged.target) ? dragged.target : null
      },
      cancelDrag(token) {
        if (dragScope?.token === token) this.stop()
      },
      cancelPickedDrag(token) {
        if (dragScope?.token !== token || (!pickedForDrag?.isConnected && !dragged?.started))
          return false
        this.stop()
        return true
      },
      selectIndex(index) { select(ancestors()[index]) },
      root() {
        if (selected && !valid(selected)) throw new Error('The selected element is no longer available. Select it again.')
        return selected
      },
      stage(value) { suspended = value; hovered = null; draw() },
      read(includeSelector, dragToken) {
        pruneDocuments()
        if (selected && !valid(selected)) {
          selected = null
          action = null
          draw()
        }
        let pick = null
        const target = includeSelector && dragToken ? this.draggedRoot(dragToken) : selected
        const rect = target && pickBounds(target)
        if (rect) {
          const styles = target.ownerDocument.defaultView.getComputedStyle(target)
          const path = ancestors(target)
          const context = includeSelector ? selectionContext(target) : null
          pick = {
            tag: tag(target), id: target.id.slice(0, 256),
            classes: (target.getAttribute('class') ?? '').slice(0, 2048),
            box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            styles: Object.fromEntries(properties.map(name => [name, styles.getPropertyValue(name).slice(0, 2048)])),
            path: path.map(element => ({ tag: tag(element), id: element.id.slice(0, 256) })),
            ...context
          }
        }
        const next = action
        action = null
        const released = drop
        drop = null
        return { picking, pick, action: next, ...(dragScope && released ? { drop: released } : {}) }
      },
      stop() {
        for (const owner of documents.keys()) detachDocument(owner)
        releaseDraggable()
        host.remove()
        delete window[key]
      }
    }
    window[key] = picker
  }
  if (command.action === 'stop') {
    if (command.dragToken) {
      picker?.cancelDrag(command.dragToken)
      picker = window[key]
    } else {
      picker?.stop()
      picker = null
    }
  }
  else if (command.action === 'start') picker.start(command.dragToken)
  else if (command.action === 'select') picker?.selectIndex(command.index)
  else if (command.action === 'suspend') picker?.stage(true)
  else if (command.action === 'resume') picker?.stage(false)
  return { requestId: command.requestId, url: location.href,
    ...(picker?.read(command.action === 'context', command.dragToken) ?? { picking: false, pick: null, action: null }) }
}
