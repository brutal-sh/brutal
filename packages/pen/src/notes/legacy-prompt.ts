import type { PenDocument, PenNode } from '../schema'

const LEGACY_PROMPT_FIELDS = new Set([
  'type',
  'id',
  'name',
  'x',
  'y',
  'width',
  'height',
  'content',
  'model'
])

/** Legacy prompts open as inert Notes. The original model identifier is only document data. */
export function legacyPromptNote(
  node: PenNode,
  version: PenDocument['version']
): PenNode | undefined {
  if (
    node.type !== 'prompt' ||
    !version ||
    !/^2\.(?:[6-9]|1\d|20|21)$/.test(version) ||
    !Object.keys(node).every((field) => LEGACY_PROMPT_FIELDS.has(field)) ||
    typeof node.content !== 'string' ||
    node.content.startsWith('$') ||
    typeof node.width !== 'number' ||
    typeof node.height !== 'number' ||
    (node.model !== undefined && typeof node.model !== 'string')
  )
    return undefined
  const { model, ...fields } = node
  const note: PenNode = { ...fields, type: 'note', color: '#AEDEFF' }
  if (typeof model === 'string') note.brutalLegacyPromptModel = model
  return note
}
