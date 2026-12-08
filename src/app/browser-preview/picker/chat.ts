import type { BrowserPickerState } from './schema'

export function browserElementAttachment({ pick, url }: BrowserPickerState) {
  if (!pick?.selector) return null

  const address = new URL(url)
  const name = `${pick.selector.split(' > ').at(-1) ?? pick.tag}.browser-element.json`
  const text = JSON.stringify({
    page:
      address.protocol === 'http:' || address.protocol === 'https:'
        ? address.origin + address.pathname
        : undefined,
    selector: pick.selector,
    frameSelectors: pick.frameSelectors,
    tag: pick.tag,
    id: pick.id || undefined,
    bounds: pick.box
  })
  return { file: new File([text], name, { type: 'application/json' }), text }
}
