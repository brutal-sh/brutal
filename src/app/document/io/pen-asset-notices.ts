import type { SceneGraph } from '@open-pencil/scene-graph'
import { hasUnavailableIconGlyph, readIcon } from '@open-pencil/scene-graph/icons'

import { notificationMessages } from '@/app/i18n/notifications'
import { toast } from '@/app/shell/ui'

export function notifyUnavailablePenAssets(graph: SceneGraph, notifyImages: boolean) {
  const invalid = new Set<string>()
  const missing = new Set<string>()
  let unavailableGlyph: string | undefined
  for (const node of graph.getAllNodes()) {
    if (!unavailableGlyph && hasUnavailableIconGlyph(graph, node))
      unavailableGlyph = readIcon(node)?.name
    if (!notifyImages) {
      if (unavailableGlyph) break
      continue
    }
    for (const paints of [node.fills, node.strokes]) {
      for (const paint of paints) {
        const source = paint.imageSource
        if (paint.type !== 'IMAGE' || paint.imageHash || !source?.unavailable) continue
        const paths = source.unavailable === 'invalid' ? invalid : missing
        paths.add(source.url)
      }
    }
  }

  const messages = notificationMessages.get()
  if (unavailableGlyph) toast.warning(messages.penIconUnavailable({ glyph: unavailableGlyph }))
  if (invalid.size) toast.warning(messages.penImagesInvalid({ paths: [...invalid].join(', ') }))
  if (missing.size) toast.warning(messages.penImagesMissing({ paths: [...missing].join(', ') }))
}
