// Fixed native operation for the two raster regions proven by editable extraction.
function controlImportRaster(command) {
  const activeKey = '__openPenImportRasterControl'
  const registryKey = '__openPenImportRasterRegions'
  const attribute = 'data-open-pen-import-raster'
  const inputEvents = ['pointerdown', 'touchstart', 'wheel', 'keydown']
  const url = location.href
  const requestId = command?.requestId
  const reply = { requestId, url }
  const appearance = [
    'background-color', 'background-image', 'background-position', 'background-size',
    'background-repeat', 'background-attachment', 'background-origin', 'background-clip',
    'border-radius', 'box-shadow', 'clip-path', 'filter', 'object-fit', 'object-position',
    'opacity', 'transform', 'translate', 'rotate', 'scale', 'visibility'
  ]
  const fail = (message) => { throw new Error(message) }
  const rectangle = (element) => {
    const { x, y, width, height } = element.getBoundingClientRect()
    return { x, y, width, height }
  }
  const documentBox = (element) => {
    const box = rectangle(element)
    return { ...box, x: box.x + scrollX, y: box.y + scrollY }
  }
  const viewport = () => ({
    viewportWidth: innerWidth, viewportHeight: innerHeight, devicePixelRatio,
    clientWidth: document.documentElement.clientWidth, clientHeight: document.documentElement.clientHeight,
    visualWidth: visualViewport?.width ?? innerWidth, visualHeight: visualViewport?.height ?? innerHeight,
    visualX: visualViewport?.offsetLeft ?? 0, visualY: visualViewport?.offsetTop ?? 0,
    visualScale: visualViewport?.scale ?? 1
  })
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const validBox = (box) => Boolean(box) && [box.x, box.y, box.width, box.height].every(Number.isFinite) &&
    box.width > 0 && box.height > 0
  const nearBox = (a, b) => validBox(a) && validBox(b) &&
    ['x', 'y', 'width', 'height'].every((key) => Math.abs(a[key] - b[key]) < 1 / 64)
  const overlaps = (a, b) =>
    a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
  const styleValues = (element, pseudo) => {
    const style = getComputedStyle(element, pseudo)
    return appearance.map((property) => style.getPropertyValue(property))
  }
  const intersects = (element, box) => {
    const rect = rectangle(element)
    return validBox(rect) && overlaps(rect, box)
  }
  function fingerprint(value) {
    const string = JSON.stringify(value)
    let a = 2166136261, b = 374761393
    for (let index = 0; index < string.length; index++) {
      const code = string.charCodeAt(index)
      a = Math.imul(a ^ code, 16777619)
      b = Math.imul(b ^ code, 2246822519)
    }
    return `${string.length}-${a >>> 0}-${b >>> 0}`
  }
  function guardRegion(state, region) {
    if (!same(state.view, viewport()) || document.fonts.status !== 'loaded')
      fail('The preview viewport or fonts changed during raster capture. Import again.')
    const registry = window[registryKey]
    const registered = registry?.regions.get(region.id)
    if (state.interrupted || state.url !== url || registry !== state.registry || registry?.requestId !== requestId ||
        registered?.owner !== region.owner || registered?.kind !== region.kind ||
        !nearBox(registered?.bounds, region.originalBounds) ||
        !region.owner.isConnected || !same(documentBox(region.owner), region.bounds))
      fail('The raster region changed after editable extraction. Import again.')
  }
  function remember(id, region, view) {
    const { owner, kind } = region
    if (!/^node-\d+$/.test(id) || !(owner instanceof HTMLElement) || !owner.isConnected ||
        !['workbench-grid', 'image-comparison'].includes(kind) || owner.getClientRects().length !== 1)
      fail('The raster region is no longer available.')
    const bounds = documentBox(owner)
    if (!nearBox(bounds, region.bounds))
      fail('The raster region moved or changed size after editable extraction. Import again.')
    const maximumTileHeight = Math.floor(view.clientHeight) - 4
    const partCount = bounds.height <= maximumTileHeight ? 1 : 2
    if (!validBox(bounds) || bounds.width > view.clientWidth || maximumTileHeight < 1 ||
        bounds.height > maximumTileHeight * 2 || (kind === 'workbench-grid' && partCount !== 1))
      fail('The raster region is too large for the unchanged preview viewport.')
    const isGrid = kind === 'workbench-grid'
    if (isGrid && Array.from(owner.childNodes).some((node) =>
      node.nodeType === Node.TEXT_NODE && node.textContent.trim()))
      fail('The workbench has ungrouped painted text.')
    const descendants = isGrid ? [] : Array.from(owner.querySelectorAll('*'))
    if (descendants.length > 128) fail('The raster region has too many descendants.')
    const elements = [owner, ...descendants]
    const surfaces = elements.map((element) => ({ element, values: styleValues(element) }))
    if (isGrid) surfaces.push({ element: owner, pseudo: '::before', values: styleValues(owner, '::before') })
    const ranges = descendants.filter((element) =>
      element instanceof HTMLInputElement && element.type === 'range')
    if (ranges.length > 1) fail('The comparison has more than one range control.')
    const range = ranges[0]
    return {
      id, owner, kind, bounds, originalBounds: { ...region.bounds }, partCount, maximumTileHeight, elements, surfaces,
      children: Array.from(owner.children), range, value: range?.value,
      images: descendants.filter((element) => element instanceof HTMLImageElement)
    }
  }
  function mark(state, element) {
    const previous = state.marks.get(element)
    if (previous) return previous
    if (element.hasAttribute(attribute)) fail('An existing page marker prevents safe raster capture.')
    const mark = `${state.requestId}-${state.marks.size}`
    state.marks.set(element, mark)
    element.setAttribute(attribute, mark)
    return mark
  }
  function rule(state, element, suffix, properties) {
    const marker = mark(state, element)
    const index = state.sheet.insertRule(`[${attribute}="${marker}"]${suffix}{}`, state.sheet.cssRules.length)
    const { style } = state.sheet.cssRules[index]
    for (const [name, value] of properties) style.setProperty(name, value, 'important')
  }
  function releasePaint(state) {
    if (state.raf) cancelAnimationFrame(state.raf)
    if (state.timer) clearTimeout(state.timer)
    state.tile?.observer?.disconnect()
    if (state.sheet)
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== state.sheet)
    for (const [element, mark] of state.marks)
      if (element.getAttribute(attribute) === mark) element.removeAttribute(attribute)
    state.marks.clear()
    const range = state.tile?.region.range
    if (range && range.value === state.tile.region.value && state.tile.scrolledRangeValue !== undefined)
      range.value = state.tile.scrolledRangeValue
    state.tile = null
    state.sheet = null
    state.raf = state.timer = 0
  }
  function restore(state) {
    if (window[activeKey] !== state) return
    delete window[activeKey]
    clearTimeout(state.timeout)
    window.removeEventListener('pagehide', state.onPageHide)
    for (const event of inputEvents) window.removeEventListener(event, state.onInput, true)
    try {
      releasePaint(state)
    } finally {
      if (state.scrolled && !state.interrupted) {
        window.scrollTo({ ...state.initialScroll, behavior: 'instant' })
        for (const region of state.regions.values())
          if (region.range?.isConnected) region.range.value = region.value
      }
    }
  }
  function prepare() {
    if (window[activeKey]) fail('Another raster capture is already preparing this page.')
    const registry = window[registryKey]
    if (registry?.requestId !== requestId || !(registry.regions instanceof Map) ||
        registry.regions.size < 1 || registry.regions.size > 2 || document.fonts.status !== 'loaded')
      fail('The raster region request has expired.')
    const view = viewport()
    if (![
      view.viewportWidth, view.viewportHeight, view.clientWidth, view.clientHeight, view.devicePixelRatio
    ].every((value) => Number.isFinite(value) && value > 0) ||
        view.visualScale !== 1 || view.visualX !== 0 || view.visualY !== 0)
      fail('The raster viewport has an unsupported position or scale.')
    const regions = new Map()
    for (const [id, region] of registry.regions) regions.set(id, remember(id, region, view))
    const state = {
      requestId, url, registry, view, regions, marks: new Map(), centered: new Map(),
      initialScroll: { left: scrollX, top: scrollY }, scrolled: false
    }
    state.onPageHide = () => {
      if (window[activeKey] !== state) return
      // This document can be retained in the back-forward cache with its picker suspended.
      try { window.__openPenElementPicker?.stage?.(false) }
      finally { restore(state) }
    }
    state.onInput = (event) => { if (event.isTrusted) state.interrupted = true }
    state.timeout = setTimeout(() => restore(state), 30000)
    window.addEventListener('pagehide', state.onPageHide, { once: true })
    for (const event of inputEvents) window.addEventListener(event, state.onInput, { capture: true, passive: true })
    window[activeKey] = state
  }
  function checkTree(region) {
    if (region.kind === 'workbench-grid') {
      if (region.children.length !== region.owner.children.length ||
          !region.children.every((child, index) => child === region.owner.children[index]))
        fail('The workbench contents changed during raster capture.')
      return
    }
    const elements = region.owner.querySelectorAll('*')
    if (elements.length !== region.elements.length - 1 ||
        !Array.from(elements).every((element, index) => element === region.elements[index + 1]))
      fail('The comparison contents changed during raster capture.')
  }
  function tileBox(tile) {
    const ownerBox = rectangle(tile.region.owner)
    return { ...ownerBox, y: ownerBox.y + tile.offsetY, height: tile.height }
  }
  function settleLater(state, tile) {
    const done = () => {
      if (state.tile !== tile) return
      if (state.raf) cancelAnimationFrame(state.raf)
      if (state.timer) clearTimeout(state.timer)
      state.raf = state.timer = 0
      tile.ready = true
    }
    state.raf = requestAnimationFrame(() => { state.raf = requestAnimationFrame(done) })
    // WKWebView can throttle animation frames while a native preview is occluded.
    state.timer = setTimeout(done, 150)
  }
  function position(state) {
    const region = state.regions.get(command.nodeId)
    const part = command.part ?? 0
    if (!region || !Number.isInteger(part) || part < 0 || part >= region.partCount)
      fail('The requested raster region part is invalid.')
    guardRegion(state, region)
    checkTree(region)
    releasePaint(state)
    const offsetY = part * region.maximumTileHeight
    const height = Math.min(region.maximumTileHeight, region.bounds.height - offsetY)
    const tile = { region, part, offsetY, height }
    state.tile = tile
    state.sheet = new CSSStyleSheet()
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, state.sheet]
    for (const { element, pseudo, values } of region.surfaces) {
      const properties = appearance.map((property, index) => [property, values[index]])
      properties.push(['transition-property', 'none'], ['animation-play-state', 'paused'])
      rule(state, element, pseudo ?? '', properties)
    }
    if (region.kind === 'workbench-grid')
      rule(state, region.owner, ' > *', [
        ['opacity', '0'], ['transition-property', 'none'], ['pointer-events', 'none']
      ])
    const { bounds } = region
    const left = Math.round(bounds.x + (bounds.width - state.view.clientWidth) / 2)
    const top = Math.round(bounds.y + offsetY + (height - state.view.clientHeight) / 2)
    state.scrolled = true
    window.scrollTo({ left, top, behavior: 'instant' })
    settleLater(state, tile)
  }
  function outsideOwners(owner) {
    const elements = document.body.querySelectorAll('*')
    if (elements.length > 5000) fail('The preview has too many elements to check for raster occlusion.')
    return Array.from(elements).filter((element) =>
      element !== owner && !owner.contains(element) && !element.contains(owner))
  }
  function painted(element) {
    const style = getComputedStyle(element)
    if (style.visibility !== 'visible' || style.opacity === '0') return false
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const ancestorStyle = getComputedStyle(ancestor)
      if (ancestorStyle.opacity === '0' || ancestorStyle.contentVisibility === 'hidden') return false
      if (ancestor instanceof HTMLDetailsElement && !ancestor.open &&
          (!CSS.supports('selector(::details-content)') ||
            getComputedStyle(ancestor, '::details-content').contentVisibility === 'hidden') &&
          !Array.from(ancestor.children).find((child) => child.localName === 'summary')?.contains(element))
        return false
    }
    return true
  }
  function hideOccluders(state, tile) {
    const layers = []
    for (const element of outsideOwners(tile.region.owner)) {
      const { position } = getComputedStyle(element)
      // Floating chrome can paint outside its own border box, such as an open menu.
      if (['sticky', 'fixed'].includes(position) && painted(element) &&
          !layers.some((layer) => layer.contains(element))) layers.push(element)
    }
    for (const element of layers) rule(state, element, '', [
      ['opacity', '0'], ['transition-property', 'none'], ['pointer-events', 'none']
    ])
    tile.occluders = layers
  }
  function guardOcclusion(tile, box) {
    for (const element of outsideOwners(tile.region.owner)) {
      if (intersects(element, box) && painted(element))
        fail('Foreign content overlaps the raster region.')
    }
    if (tile.occluders.some((element) => !element.isConnected || getComputedStyle(element).opacity !== '0'))
      fail('Floating content changed during raster capture.')
  }
  function sampleRegion(region) {
    const range = region.range
    const images = region.images.map((image) => [image.currentSrc, image.naturalWidth, image.naturalHeight])
    const styles = region.surfaces.map(({ element, pseudo }) => styleValues(element, pseudo))
    const boxes = region.elements.map(documentBox)
    const ancestors = []
    for (let parent = region.owner.parentElement; parent; parent = parent.parentElement)
      ancestors.push(styleValues(parent))
    const text = region.kind === 'image-comparison' ? region.owner.textContent : null
    return fingerprint([region.kind, boxes, styles, ancestors, range?.value,
      range?.disabled, range?.min, range?.max, range?.step, images, text])
  }
  function verify(state) {
    const tile = state.tile
    if (!tile || tile.region.id !== command.nodeId || (command.part ?? 0) !== tile.part)
      fail('The requested raster region was not positioned.')
    const { region } = tile
    guardRegion(state, region)
    checkTree(region)
    if (!tile.ready) return { ...reply, pending: true }
    const box = tileBox(tile)
    if (!validBox(box) || box.x < 0 || box.y < 0 ||
        box.x + box.width > state.view.clientWidth || box.y + box.height > state.view.clientHeight)
      fail('The raster region is not fully exposed at the original viewport size.')
    if (!tile.occluders) {
      hideOccluders(state, tile)
      if (region.range) {
        tile.scrolledRangeValue = region.range.value
        region.range.value = region.value
      }
      tile.ready = false
      settleLater(state, tile)
      return { ...reply, pending: true }
    }
    if (region.images.some((image) => !image.complete)) return { ...reply, pending: true }
    if (region.images.some((image) => !image.naturalWidth || !image.naturalHeight) ||
        region.surfaces.some(({ element, pseudo, values }) => !same(styleValues(element, pseudo), values)) ||
        (region.range && region.range.value !== region.value) ||
        (region.kind === 'workbench-grid' && region.children.some((element) => getComputedStyle(element).opacity !== '0')) ||
        !document.adoptedStyleSheets.includes(state.sheet) ||
        Array.from(state.marks).some(([element, token]) => element.getAttribute(attribute) !== token))
      fail('The browser could not keep the original raster appearance stable.')
    guardOcclusion(tile, box)
    const regionFingerprint = sampleRegion(region)
    const fingerprintOfTile = fingerprint([box, scrollX, scrollY, regionFingerprint])
    const previous = state.centered.get(region)
    if (previous && previous !== regionFingerprint)
      fail('The raster region appearance changed between captures.')
    state.centered.set(region, regionFingerprint)
    if (tile.mutated || tile.observer?.takeRecords().length)
      fail('The raster region changed during capture.')
    if (!tile.observer) {
      tile.observer = new MutationObserver(() => { tile.mutated = true })
      tile.observer.observe(region.owner, { subtree: true, childList: true, attributes: true, characterData: true })
    }
    return {
      ...reply, box, fingerprint: fingerprintOfTile, regionFingerprint,
      viewportWidth: state.view.viewportWidth, viewportHeight: state.view.viewportHeight,
      devicePixelRatio: state.view.devicePixelRatio,
      part: tile.part, partCount: region.partCount, offsetY: tile.offsetY, regionHeight: region.bounds.height
    }
  }
  try {
    if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(requestId))
      fail('Invalid raster capture request.')
    const state = window[activeKey]
    if (command.action === 'restore') {
      if (state && state.requestId !== requestId) fail('The raster capture request has expired.')
      if (state) restore(state)
      return reply
    }
    if (command.url !== url) fail('The preview changed during raster capture. Import again.')
    if (command.action === 'prepare') {
      prepare()
      return reply
    }
    if (!state || state.requestId !== requestId) fail('The raster capture request has expired.')
    if (command.action === 'position') {
      position(state)
      return { ...reply, pending: true }
    }
    if (command.action === 'verify') return verify(state)
    fail('The raster capture action is invalid.')
  } catch (error) {
    return { ...reply, error: error instanceof Error ? error.message : 'Raster capture failed.' }
  }
}
