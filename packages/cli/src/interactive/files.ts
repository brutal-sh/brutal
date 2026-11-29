import { extname, resolve } from 'node:path'

import { flushPendingLayout } from '@open-pencil/core/figma-api'
import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'
import { writeFileAtomic } from '@open-pencil/core/node/fs'
import type { SceneGraph } from '@open-pencil/scene-graph'

const io = new IORegistry(BUILTIN_IO_FORMATS)

export function interactiveOutput(path: string): { path: string; format: 'brut' | 'pen' | 'fig' } {
  const format = extname(path).slice(1).toLowerCase()
  if (format !== 'brut' && format !== 'pen' && format !== 'fig')
    throw new Error('Interactive output must end in .brut, .pen, or .fig.')
  return { path: resolve(path), format }
}

export async function saveInteractiveDocument(graph: SceneGraph, path: string): Promise<void> {
  const output = interactiveOutput(path)
  flushPendingLayout(graph)
  const result = await io.writeDocument(
    output.format,
    graph,
    output.format === 'fig' ? { renderThumbnail: true } : undefined
  )
  await writeFileAtomic(output.path, result.data, { fallback: 'refuse' })
}
