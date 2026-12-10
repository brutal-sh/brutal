// Fixed native operation. The picker can target an existing element; callers supply no page script or selector.
function createExtraction(requestId, phase, selected, macOS, dragToken, includeMetadata) {
  return {
    requestId, phase, macOS, dragToken, includeMetadata,
    rasterHomepage: macOS && !selected &&
      location.origin === 'https://brutal.sh' && location.pathname === '/',
    rasterRegions: new Map(),
    imageSlots: [],
    gridDecorations: new WeakMap(),
    rectangularClips: new WeakSet(),
    propagatedBodyColors: new WeakMap(),
    observedFrames: new Map(),
    frameOffset: { x: 0, y: 0 },
    origin: { x: 0, y: 0 },
    diagnostics: [],
    nodes: [],
    nodesById: new Map(),
    rootStackLevels: new Map(),
    hiddenStackPaths: [],
    textLength: 0,
    imageLength: 0,
    standardFamilies: new Map()
  }
}

function collectPage(ctx, root, selection, imageState) {
  const owner = root?.ownerDocument
  if (document.readyState !== 'complete' || document.fonts.status !== 'loaded' ||
    owner?.readyState !== 'complete' || owner.fonts.status !== 'loaded')
    throw new Error('Wait for the page to finish loading.')
  const rect = root.getBoundingClientRect()
  if (selection) ctx.origin = { x: rect.x + scrollX, y: rect.y + scrollY }
  const width = selection ? Math.ceil(rect.width) : Math.max(innerWidth, document.documentElement.scrollWidth, document.body.scrollWidth)
  const height = selection ? Math.ceil(rect.height) : Math.max(innerHeight, document.documentElement.scrollHeight, document.body.scrollHeight)
  if (width < 1 || height < 1) throw new Error('The selected element has no visible bounds.')
  if (width > 32768 || height > 32768) throw new Error('This page exceeds the 32768-pixel import dimensions.')
  const rootStyle = styleFor(document.documentElement)
  const propagatedBodyColor = selection ? null : bodyCanvasColor(rootStyle, root, styleFor(root))
  if (propagatedBodyColor) ctx.propagatedBodyColors.set(document, propagatedBodyColor)
  walk(ctx, root, null, root.tagName.toLowerCase(), 0)
  if (ctx.phase === 'prepare') {
    const pending = prepareImages(ctx, root)
    if (pending) return pending
  }
  for (const { node, style, path, box, layer } of ctx.imageSlots) {
    const poster = ctx.phase === 'finish' ? imageState.posters.get(node) : undefined
    layer.image = layer.tag === 'video' ? videoBytes(ctx, node, poster, style, path, box) : imageBytes(ctx, node, style, path, box)
  }
  const background = propagatedBodyColor ?? rootStyle.backgroundColor
  return pageResult(ctx, selection, width, height, background)
}


function pageResult(ctx, selection, width, height, background) {
  const orderedNodes = paintOrderedNodes(ctx)
  const manifest = {}
  if (ctx.rasterRegions.size && !ctx.diagnostics.length) {
    const registry = { requestId: ctx.requestId, regions: ctx.rasterRegions }
    window[rasterRegistryKey] = registry
    setTimeout(() => {
      if (window[rasterRegistryKey] === registry) delete window[rasterRegistryKey]
    }, 30000)
    manifest.rasterRegions = [...ctx.rasterRegions].map(([nodeId, region]) => ({ nodeId, kind: region.kind }))
  }
  const title = ctx.dragToken && selection
    ? selection.getAttribute('aria-label')?.trim() || selection.id || selection.tagName.toLowerCase()
    : document.title
  return { version: 1, requestId: ctx.requestId, url: location.href, title: title.slice(0, 256),
    width, height, viewportWidth: innerWidth, viewportHeight: innerHeight,
    background: selection ? transparentBackground : background === transparentBackground ? 'rgb(255, 255, 255)' : background,
    nodes: orderedNodes, diagnostics: ctx.diagnostics, ...manifest }
}

function extractPage(requestId, selected = false, phase = 'extract', expectedURL = location.href, macOS = false, dragToken = null, includeMetadata = false) {
  const ctx = createExtraction(requestId, phase, selected, macOS, dragToken, includeMetadata)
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
    return collectPage(ctx, root, selection, imageState)
  } catch (error) {
    return { requestId, error: error instanceof Error ? error.message : 'Page extraction failed.' }
  }
}
