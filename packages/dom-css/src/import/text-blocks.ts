import type { DesignElement, DesignNode } from '../types'

const TEXT_BLOCK_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
export const LIST_TAGS = new Set(['ul', 'ol'])

/** Whether the element holds only characters: text, inline elements, and line breaks. */
export function isInlineContent(
  element: DesignElement,
  isInlineElement: (element: DesignElement) => boolean
): boolean {
  return element.children.every(
    (child) =>
      child.type === 'text' ||
      child.tagName.toLowerCase() === 'br' ||
      (isInlineElement(child) && isInlineContent(child, isInlineElement))
  )
}

export function isWhitespace(node: DesignNode): boolean {
  return node.type === 'text' && node.text.trim() === ''
}

function isList(
  element: DesignElement,
  isListPlain: (element: DesignElement) => boolean,
  isPlain: (element: DesignElement) => boolean
): boolean {
  if (!LIST_TAGS.has(element.tagName.toLowerCase()) || !isListPlain(element)) return false
  return element.children.every(
    (child) =>
      isWhitespace(child) ||
      (child.type === 'element' && child.tagName.toLowerCase() === 'li' && isListItem(child))
  )

  function isListItem(item: DesignElement): boolean {
    return item.children.every(
      (child) =>
        child.type === 'text' ||
        child.tagName.toLowerCase() === 'br' ||
        isList(child, isPlain, isPlain) ||
        (!LIST_TAGS.has(child.tagName.toLowerCase()) && isPlain(child))
    )
  }
}

/**
 * Whether the element holds text in blocks, as Figma keeps it in one layer: it is a list, or
 * holds only paragraphs, headings, and lists of characters with no box of their own.
 */
export function holdsTextBlocks(
  element: DesignElement,
  isPlain: (element: DesignElement) => boolean,
  isInlineElement: (element: DesignElement) => boolean
): boolean {
  if (LIST_TAGS.has(element.tagName.toLowerCase())) return isList(element, () => true, isPlain)
  const blocks = element.children.filter((child) => !isWhitespace(child))
  return (
    blocks.length > 0 &&
    blocks.every(
      (child) =>
        child.type === 'element' &&
        (isList(child, isPlain, isPlain) ||
          (TEXT_BLOCK_TAGS.has(child.tagName.toLowerCase()) &&
            isPlain(child) &&
            isInlineContent(child, isInlineElement)))
    )
  )
}
