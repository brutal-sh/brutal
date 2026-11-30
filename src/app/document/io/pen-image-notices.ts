import type { SceneGraph } from '@open-pencil/scene-graph'

import { notificationMessages } from '@/app/i18n/notifications'
import { toast } from '@/app/shell/ui'

export function notifyUnavailablePenImages(graph: SceneGraph) {
  const invalid = new Set<string>()
  const missing = new Set<string>()
  for (const node of graph.getAllNodes()) {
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
  if (invalid.size) toast.warning(messages.penImagesInvalid({ paths: [...invalid].join(', ') }))
  if (missing.size) toast.warning(messages.penImagesMissing({ paths: [...missing].join(', ') }))
}
