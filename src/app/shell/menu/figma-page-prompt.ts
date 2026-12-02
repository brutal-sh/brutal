import { shallowRef } from 'vue'

import type { FigmaImportPage } from './actions/import'

export const figmaPagePrompt = shallowRef<{
  fileName: string
  pages: readonly FigmaImportPage[]
} | null>(null)
let resolvePage: ((pageId: string | null) => void) | null = null

export function answerFigmaPage(pageId: string | null): void {
  const resolve = resolvePage
  resolvePage = null
  figmaPagePrompt.value = null
  resolve?.(pageId)
}

export function requestFigmaPage(
  fileName: string,
  pages: readonly FigmaImportPage[]
): Promise<string | null> {
  answerFigmaPage(null)
  return new Promise((resolve) => {
    resolvePage = resolve
    figmaPagePrompt.value = { fileName, pages }
  })
}
