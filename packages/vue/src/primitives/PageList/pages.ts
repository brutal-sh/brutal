import { computed } from 'vue'

import type { Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'

interface PageListSnapshot {
  pages: SceneNode[]
  rows: { name: string; empty: boolean }[]
}

/**
 * Keep page rows stable while edits leave their order, names and divider state unchanged.
 * Adapted from OpenPencil under the MIT license.
 * https://github.com/open-pencil/open-pencil/pull/2530
 */
export function usePageListRows(editor: Editor) {
  const snapshot = computed<PageListSnapshot>((previous) => {
    void editor.state.sceneVersion
    const pages = editor.graph.getPages()
    if (
      previous &&
      pages.length === previous.pages.length &&
      pages.every((page, index) => {
        const row = previous.rows[index]
        // A file reload can replace page objects with the same IDs and row contents.
        return (
          page === previous.pages[index] &&
          page.name === row.name &&
          (page.childIds.length === 0) === row.empty
        )
      })
    ) {
      return previous
    }

    return {
      pages,
      rows: pages.map((page) => ({ name: page.name, empty: page.childIds.length === 0 }))
    }
  })

  return computed(() => snapshot.value.pages)
}
