(expectedUrl) => {
  if (location.href !== expectedUrl || !document.body || document.visibilityState === 'hidden') {
    return null
  }
  const maxLength = 4000
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const bounds = document.createRange()
  const parts = []
  let length = 0

  for (let scanned = 0; scanned < 8000 && length < maxLength; scanned++) {
    const node = walker.nextNode()
    if (!node) break
    const parent = node.parentElement
    if (!parent || !node.data.trim() || parent.closest(
      'script,style,noscript,template,form,input,textarea,select,option,datalist,[contenteditable],[hidden],[aria-hidden="true"]'
    )) continue
    if (!parent.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) continue

    bounds.selectNodeContents(node)
    const rects = Array.from(bounds.getClientRects()).filter((rect) => rect.width && rect.height)
    if (!rects.length || !rects.every((rect) => {
      if (rect.left < 0 || rect.top < 0 || rect.right > innerWidth || rect.bottom > innerHeight) {
        return false
      }
      const topElement = document.elementFromPoint(
        (rect.left + rect.right) / 2,
        (rect.top + rect.bottom) / 2
      )
      return topElement !== null && parent.contains(topElement)
    })) continue
    const text = node.data.slice(0, maxLength - length).replace(/\s+/g, ' ').trim()
    if (text) {
      parts.push(text)
      length += text.length + 1
    }
  }

  return parts.join('\n')
}
