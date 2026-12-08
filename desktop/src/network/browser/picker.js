// Own page-side picker. It has no app IPC, filesystem or network access.
function controlPicker(command) {
  const key = '__openPenElementPicker'
  let picker = window[key]
  if (command.action === 'start' && !picker) {
    const host = document.createElement('div')
    host.setAttribute('data-open-pen-picker', '')
    host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647'
    const shadow = host.attachShadow({ mode: 'closed' })
    const outline = document.createElement('div')
    outline.style.cssText = 'position:absolute;display:none;box-sizing:border-box;pointer-events:none;background:rgba(61,153,255,.1);outline:1px solid #3D99FF;outline-offset:-1px'
    const label = document.createElement('span')
    label.style.cssText = 'position:absolute;left:0;bottom:100%;max-width:60vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-radius:4px;padding:2px 4px;background:#3D99FF;color:white;font:12px/1 Inter,system-ui,sans-serif'
    outline.append(label)
    shadow.append(outline)
    document.documentElement.append(host)
    const cursor = document.createElement('style')
    document.documentElement.append(cursor)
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
    const valid = element => element instanceof Element && element.isConnected &&
      element !== host && element !== cursor && !host.contains(element) &&
      !['html', 'head', 'script', 'style', 'link', 'meta'].includes(tag(element))
    const eventElement = event => event.composedPath()[0]
    const isShadowSlot = element => element instanceof HTMLSlotElement &&
      element.getRootNode() instanceof ShadowRoot
    function composedParent(element) {
      const parent = element.parentNode
      return element.assignedSlot ?? (parent instanceof ShadowRoot ? parent.host : element.parentElement)
    }
    function pickerParent(element) {
      let parent = composedParent(element)
      while (isShadowSlot(parent)) parent = composedParent(parent)
      return parent
    }
    function pickerChildren(element) {
      const assigned = isShadowSlot(element) ? element.assignedNodes() : []
      const children = assigned.length ? assigned : (element.shadowRoot ?? element).children
      return Array.from(children)
        .flatMap(child => isShadowSlot(child) ? pickerChildren(child) : [child])
        .filter(valid)
    }
    function ancestors(parentOf = pickerParent) {
      const path = []
      for (let element = selected; element && path.length < 64; element = parentOf(element)) {
        if (tag(element) === 'html') break
        path.unshift(element)
      }
      return path
    }
    function selectionSelector() {
      // The write-back selector is evaluated in the document DOM, where shadow children are inaccessible.
      const path = ancestors(element => element.parentElement)
      if (path[0]?.parentElement !== document.documentElement) return null
      const segments = path.map(element => {
        let index = 1
        for (let sibling = element.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
          index++
        }
        return `${CSS.escape(element.localName)}:nth-child(${index})`
      })
      const selector = [':root', ...segments].join(' > ')
      return selector.length <= 2048 ? selector : null
    }
    function draw() {
      const picked = dragScope ? pickedForDrag : selected
      const target = hovered?.isConnected ? hovered : picked?.isConnected ? picked : null
      cursor.textContent = suspended ? '' : dragScope ? 'html,html *{cursor:grab!important}' :
        picking ? 'html,html *{cursor:crosshair!important}' : ''
      host.style.display = suspended ? 'none' : 'block'
      if (!target) {
        outline.style.display = 'none'
        return
      }
      const rect = target.getBoundingClientRect()
      Object.assign(outline.style, {
        display: 'block', left: `${rect.x}px`, top: `${rect.y}px`,
        width: `${rect.width}px`, height: `${rect.height}px`,
        outlineWidth: target === picked ? '1px' : '2px'
      })
      label.textContent = tag(target)
      label.style.bottom = rect.top < 18 ? 'auto' : '100%'
      label.style.top = rect.top < 18 ? '0' : 'auto'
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
      const target = element instanceof Element ? element.closest('svg') ?? element : null
      if (!valid(target) || target === document.body) return
      // HTML elements have native drag behavior. Use the SVG's HTML parent only as the handle.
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
      const { clientX: x, clientY: y } = event
      if (!suspended && (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight))
        drop = { x, y, viewportWidth: innerWidth, viewportHeight: innerHeight }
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
      if (!selected?.isConnected) return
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
    window.addEventListener('pointermove', move, true)
    window.addEventListener('mouseleave', leave, true)
    window.addEventListener('click', click, true)
    window.addEventListener('keydown', keydown, true)
    window.addEventListener('pointerdown', pointerDown, true)
    window.addEventListener('pointerup', releaseDraggable, true)
    window.addEventListener('dragstart', dragStart, true)
    window.addEventListener('dragend', dragEnd, true)
    window.addEventListener('scroll', draw, true)
    window.addEventListener('resize', draw)
    picker = {
      start(token) {
        releaseDraggable()
        dragged = null
        pickedForDrag = null
        drop = null
        dragScope = token ? { token, url: location.href } : null
        picking = true; hovered = null; action = null; draw()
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
        if (selected && !selected.isConnected) throw new Error('The selected element is no longer available. Select it again.')
        return selected
      },
      stage(value) { suspended = value; hovered = null; draw() },
      read(includeSelector) {
        if (selected && !selected.isConnected) { selected = null; draw() }
        let pick = null
        if (selected) {
          const rect = selected.getBoundingClientRect()
          const styles = getComputedStyle(selected)
          const path = ancestors()
          const selector = includeSelector ? selectionSelector() : null
          pick = {
            tag: tag(selected), id: selected.id.slice(0, 256),
            classes: (selected.getAttribute('class') ?? '').slice(0, 2048),
            box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            styles: Object.fromEntries(properties.map(name => [name, styles.getPropertyValue(name).slice(0, 2048)])),
            path: path.map(element => ({ tag: tag(element), id: element.id.slice(0, 256) })),
            ...(selector ? { selector } : {})
          }
        }
        const next = action
        action = null
        const released = drop
        drop = null
        return { picking, pick, action: next, ...(dragScope && released ? { drop: released } : {}) }
      },
      stop() {
        window.removeEventListener('pointermove', move, true)
        window.removeEventListener('mouseleave', leave, true)
        window.removeEventListener('click', click, true)
        window.removeEventListener('keydown', keydown, true)
        window.removeEventListener('pointerdown', pointerDown, true)
        window.removeEventListener('pointerup', releaseDraggable, true)
        window.removeEventListener('dragstart', dragStart, true)
        window.removeEventListener('dragend', dragEnd, true)
        releaseDraggable()
        window.removeEventListener('scroll', draw, true)
        window.removeEventListener('resize', draw)
        host.remove()
        cursor.remove()
        delete window[key]
      }
    }
    window[key] = picker
    draw()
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
    ...(picker?.read(command.action === 'context') ?? { picking: false, pick: null, action: null }) }
}
