// Resolve configured spacing against the browser's layout without inserting probes in the page.
function pickerLayoutGaps(target, style, bounds, hasUnscaledGeometry) {
  const grid = style.display === 'grid' || style.display === 'inline-grid'
  const flex = style.display === 'flex' || style.display === 'inline-flex'
  if (!grid && !flex) return { regions: [], summary: '' }

  const pixels = value => value.endsWith('px') ? Number(value.slice(0, -2)) : NaN
  const active = value => value && value !== 'normal' && pixels(value) !== 0
  const format = value => Number.isFinite(pixels(value)) ? `${pixels(value)} px` : value
  const { rowGap, columnGap } = style
  const summary = [
    active(rowGap) ? `Row gap ${format(rowGap)}` : '',
    active(columnGap) ? `Column gap ${format(columnGap)}` : ''
  ].filter(Boolean).join(' · ')
  if (!summary) return { regions: [], summary }

  const width = target.clientWidth
  const height = target.clientHeight
  const sides = ['top', 'right', 'bottom', 'left']
  const border = sides.map(side => pixels(style.getPropertyValue(`border-${side}-width`)))
  const padding = sides.map(side => pixels(style.getPropertyValue(`padding-${side}`)))
  const [top, right, bottom, left] = border
  const [padTop, padRight, padBottom, padLeft] = padding
  if (!border.every(Number.isFinite) || !padding.every(Number.isFinite) ||
    Math.abs(bounds.width - left - right - width) > 1 ||
    Math.abs(bounds.height - top - bottom - height) > 1) return { regions: [], summary }
  const content = {
    x: bounds.x + left + padLeft, y: bounds.y + top + padTop,
    width: bounds.width - left - right - padLeft - padRight,
    height: bounds.height - top - bottom - padTop - padBottom
  }
  const vertical = style.writingMode === 'vertical-rl' || style.writingMode === 'vertical-lr'
  if ((!vertical && style.writingMode !== 'horizontal-tb') || content.width <= 0 ||
    content.height <= 0) return { regions: [], summary }
  function band(alongX, start, size) {
    const origin = alongX ? content.x : content.y
    const length = alongX ? content.width : content.height
    const from = Math.max(start, origin)
    const visibleSize = Math.max(0, Math.min(start + size, origin + length) - from)
    return alongX
      ? { x: from, y: content.y, width: visibleSize, height: content.height }
      : { x: content.x, y: from, width: content.width, height: visibleSize }
  }

  function gridBands(template, gap, alongX, reversed, alignment) {
    if (!(gap > 0) || /\\/.test(template)) return []
    const sizes = template.replace(/\[[^\]]*\]/g, ' ').trim().split(/\s+/).map(pixels)
    // A zero-size track can be an auto-fit collapse with different gutter rules.
    if (sizes.length < 2 || sizes.length > 65 ||
      !sizes.every(size => Number.isFinite(size) && size > 0)) return []
    const length = alongX ? content.width : content.height
    const origin = alongX ? content.x : content.y
    const scroll = alongX ? target.scrollLeft : target.scrollTop
    const occupied = sizes.reduce((sum, size) => sum + size, gap * (sizes.length - 1))
    const free = length - occupied
    const positional = alignment.replace(/^(safe|unsafe) /, '')
    let offset = 0
    if (free < -1 && !['normal', 'stretch', 'start'].includes(positional)) return []
    if (positional === 'center') offset = free / 2
    else if (positional === 'end' || (alongX && positional === (reversed ? 'left' : 'right'))) {
      offset = free
    } else if (!['normal', 'stretch', 'start', alongX && (reversed ? 'right' : 'left')].includes(positional)) {
      // Distributive alignment may enlarge the gutter beyond the configured gap.
      if (Math.abs(free) > 1 || !positional.startsWith('space-')) return []
    }
    return sizes.slice(0, -1).map(size => {
      offset += size
      const start = reversed ? origin + length - offset - gap : origin + offset
      offset += gap
      return band(alongX, start - scroll, gap)
    })
  }

  function flexBands() {
    const row = style.flexDirection.startsWith('row')
    const gap = pixels(row ? columnGap : rowGap)
    if (!(gap > 0) || style.flexWrap !== 'nowrap' || target.childNodes.length > 128 ||
      target.shadowRoot || target.localName === 'slot') return []
    const alongX = row !== vertical
    const view = target.ownerDocument.defaultView
    const hostRect = target.getBoundingClientRect()
    const xOffset = bounds.x - hostRect.x
    const yOffset = bounds.y - hostRect.y
    const items = []
    for (const child of target.childNodes) {
      if (child.nodeType === Node.TEXT_NODE && child.textContent.trim()) return []
      if (child.nodeType !== Node.ELEMENT_NODE) continue
      const childStyle = view.getComputedStyle(child)
      if (childStyle.display === 'none' || ['fixed', 'absolute'].includes(childStyle.position)) continue
      if (childStyle.display === 'contents' || childStyle.position === 'sticky' ||
        (childStyle.position === 'relative' && sides.some(side => childStyle[side] !== 'auto')) ||
        !hasUnscaledGeometry(childStyle)) return []
      const margin = sides.map(side => pixels(childStyle.getPropertyValue(`margin-${side}`)))
      if (!margin.every(Number.isFinite)) return []
      const rect = child.getBoundingClientRect()
      items.push({
        start: alongX ? rect.left + xOffset - margin[3] : rect.top + yOffset - margin[0],
        end: alongX ? rect.right + xOffset + margin[1] : rect.bottom + yOffset + margin[2]
      })
    }
    for (const pseudo of ['::before', '::after']) {
      const pseudoStyle = view.getComputedStyle(target, pseudo)
      if (!['none', 'normal'].includes(pseudoStyle.content) && pseudoStyle.display !== 'none' &&
        !['absolute', 'fixed'].includes(pseudoStyle.position)) return []
    }
    items.sort((a, b) => a.start - b.start)
    return items.slice(1).flatMap((next, index) => {
      const previous = items[index]
      if (Math.abs(next.start - previous.end - gap) > .1) return []
      return [band(alongX, previous.end, gap)]
    })
  }

  const regions = grid ? [
    ...gridBands(style.gridTemplateRows, pixels(rowGap), vertical, style.writingMode === 'vertical-rl', style.alignContent),
    ...gridBands(style.gridTemplateColumns, pixels(columnGap), !vertical, style.direction === 'rtl', style.justifyContent)
  ] : flexBands()
  return { regions: regions.filter(region => region.width > 0 && region.height > 0), summary }
}
