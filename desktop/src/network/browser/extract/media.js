function paintedImageBytes(ctx, source, naturalWidth, naturalHeight, style, path, box, background) {
  if (sides.some((side) =>
    parseFloat(style.getPropertyValue(`padding-${side}`)) > 0 ||
    parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0)) {
    issue(ctx, path, 'Images with padding or borders are not supported by editable import yet.')
    return undefined
  }
  if (style.objectPosition !== '50% 50%') {
    issue(ctx, path, 'This image uses an unsupported object position.')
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
    if (png.length > 3 * 1024 * 1024 || ctx.imageLength + png.length > 10 * 1024 * 1024)
      throw new Error('Image size limit')
    ctx.imageLength += png.length
    return png
  } catch {
    issue(ctx, path, 'Image pixels are unavailable or too large (including cross-origin images without CORS).')
    return undefined
  }
}

function imageBytes(ctx, element, style, path, box, background) {
  if (!element.complete || !element.naturalWidth || !element.naturalHeight) {
    issue(ctx, path, 'The image is not loaded. Wait for loading and import again.')
    return undefined
  }
  return paintedImageBytes(ctx, element, element.naturalWidth, element.naturalHeight, style, path, box, background)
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

function videoBytes(ctx, video, poster, style, path, box) {
  if (hasVideoOverlay(video)) {
    issue(ctx, path, 'Browser video controls and captions cannot be preserved in a still image.')
    return undefined
  }
  if (!video.srcObject && !video.error && !video.seeking) {
    if (poster && poster.url === videoPosterURL(video)) {
      return imageBytes(ctx, poster.image, style, path, box, style.backgroundColor)
    }
    // A paused, never-played video at zero with a poster may still be showing that poster even
    // after decoding its first frame. Only use decoded pixels when the distinction is known.
    if (video.readyState >= video.HAVE_CURRENT_DATA && video.videoWidth && video.videoHeight &&
      (!video.getAttribute('poster')?.trim() || !video.paused || video.currentTime > 0 || video.played.length)) {
      return paintedImageBytes(ctx, video, video.videoWidth, video.videoHeight, style, path, box, style.backgroundColor)
    }
  }
  issue(ctx, path, 'The visible video pixels are unavailable for editable import.')
  return undefined
}

function prepareImages(ctx, root) {
  const images = []
  const posters = new Map()
  for (const { node, layer } of ctx.imageSlots) {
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
    const state = { requestId: ctx.requestId, root, images, posters, frames: ctx.observedFrames }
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
    return { requestId: ctx.requestId, url: location.href, pendingImages: true }
  }
}
