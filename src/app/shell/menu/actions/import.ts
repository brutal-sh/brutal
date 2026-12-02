import type { Editor } from '@open-pencil/core'
import { captureClipboardSnapshot } from '@open-pencil/core/clipboard'
import { readFigFile } from '@open-pencil/core/io/formats/fig'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { IMPORTABLE_RASTER_TYPES, isSVGFile } from '@open-pencil/scene-graph/images'
import type { Vector } from '@open-pencil/scene-graph/primitives'

export interface FigmaImportPage {
  id: string
  name: string
  empty: boolean
}

function detachOffPageInstances(graph: SceneGraph, pageId: string) {
  const detached = new Set<string>()
  for (const node of graph.getAllNodes()) {
    if (
      node.type === 'INSTANCE' &&
      graph.isDescendant(node.id, pageId) &&
      (!node.componentId || !graph.isDescendant(node.componentId, pageId))
    ) {
      graph.detachInstance(node.id)
      detached.add(node.id)
    }
  }
  if (detached.size === 0) return

  // The detached frame owns its copied children. Keep provenance inside any still-linked instance.
  for (const node of graph.getAllNodes()) {
    if (node.type === 'INSTANCE' || !node.componentId) continue
    const owner = graph.closest(
      node.id,
      (ancestor) => ancestor.type === 'INSTANCE' || detached.has(ancestor.id)
    )
    if (owner && detached.has(owner.id)) graph.updateNode(node.id, { componentId: null })
  }
}

/** Insert into the chosen document through the same undoable operations as paste/drop. */
export async function importCanvasFile(
  editor: Editor,
  file: File,
  point: Vector,
  isCurrent: () => boolean,
  chooseFigmaPage?: (pages: readonly FigmaImportPage[]) => Promise<string | null>
): Promise<void> {
  const destinationGraph = editor.graph
  const destinationPageId = editor.state.currentPageId
  function checkDestination() {
    if (editor.state.readOnly) throw new Error('Choose an editable design before importing.')
    if (
      editor.graph !== destinationGraph ||
      editor.state.currentPageId !== destinationPageId ||
      !isCurrent()
    ) {
      throw new Error('The import destination changed. Choose Import again.')
    }
  }
  checkDestination()
  if (file.name.toLowerCase().endsWith('.fig')) {
    const graph = await readFigFile(file, { populate: 'all' })
    checkDestination()
    const pages = graph.getPages()
    const choosePage = pages.length > 1
    const pageId = choosePage
      ? await chooseFigmaPage?.(
          pages.map(({ id, name, childIds }) => ({ id, name, empty: childIds.length === 0 }))
        )
      : pages[0]?.id
    if (choosePage && !pageId) return
    checkDestination()
    const page = pages.find(({ id }) => id === pageId)
    if (!page) throw new Error('This Figma page has no layers to import.')
    const children = graph.getChildren(page.id)
    if (!children.length) throw new Error('This Figma page has no layers to import.')
    if (choosePage) detachOffPageInstances(graph, page.id)
    const snapshot = captureClipboardSnapshot(graph, children)
    if (choosePage) {
      // The selected page already includes its nested component definitions.
      snapshot.componentDependencies = snapshot.componentDependencies.filter(
        ({ id }) => !graph.isDescendant(id, page.id)
      )
    }
    await editor.pasteSnapshot(snapshot, point, { atPageRoot: choosePage })
    return
  }
  if (!IMPORTABLE_RASTER_TYPES.has(file.type) && !isSVGFile(file))
    throw new Error('Choose a supported image, SVG, or Figma file.')
  const before = new Set(editor.state.selectedIds)
  await editor.placeFiles([file], point.x, point.y, checkDestination)
  if (![...editor.state.selectedIds].some((id) => !before.has(id)))
    throw new Error(
      'No layers were imported. Check the file and wait for the canvas to finish loading.'
    )
}
