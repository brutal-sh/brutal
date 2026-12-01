import { limitAsync } from 'es-toolkit/promise'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { instanceMainComponent } from '@open-pencil/scene-graph/instances'
import type { Color } from '@open-pencil/scene-graph/primitives'

import type { InterfaceTheme } from '#core/constants'
import {
  getPageColor,
  setDefaultPageBackground,
  setPageBackgrounds
} from '#core/figma-api/page-backgrounds'
import type { ViewportTransform } from '#core/geometry/types'
import {
  canUseFigPopulationWorker,
  createFigPopulationWorker
} from '#core/kiwi/fig/population/client'
import { isReaderPagePending, recoverReaderPage } from '#core/kiwi/fig/session/document-state'
import { computeAllLayouts } from '#core/layout'
import { fontManager } from '#core/text/fonts'
import { collectGraphFontRequirements } from '#core/text/requirements'
import { missingGraphFontScripts } from '#core/text/resolved-requirements'

import { recordEdit } from './history/edit'
import { createPageViewportStore } from './page-viewports'
import { createPageLayouts } from './pages/layouts'
import type { EditorContext } from './types'

export interface PageSwitchProgress {
  phase:
    | 'populating-page'
    | 'resolving-fonts'
    | 'resolving-fallbacks'
    | 'layout'
    | 'drawing-shaders'
  detail?: string
  completed?: number
  total?: number
}

export interface PreparePageOptions {
  onProgress?: (progress: PageSwitchProgress) => void
  signal?: AbortSignal
}

export interface PreparedPage {
  pageId: string
  generation: number
}

export type SwitchPageOptions = PreparePageOptions

function throwIfAborted(signal?: AbortSignal): void {
  signal?.throwIfAborted()
}

const MAX_CONCURRENT_FONT_LOADS = 4
/** What preparing a page needs drawn once it is laid out, such as its shaders' frames. */
interface PageDrawing {
  drawPageShaderFrames(
    pageId: string,
    options: { signal?: AbortSignal; onProgress?: (progress: PageSwitchProgress) => void }
  ): Promise<void>
}

/**
 * The other pages that hold the component sets instances on `pageId` show a variant of,
 * nested instances included. A set on Figma's internal canvas is a copy of a library's, kept
 * with only what the file uses, so its page is left out.
 */
export function componentSetPages(graph: SceneGraph, pageId: string): string[] {
  const pages = new Set<string>()
  const visit = (id: string): void => {
    for (const node of graph.getChildren(id)) {
      if (node.type === 'INSTANCE') {
        const component = instanceMainComponent(graph, node)
        const set = component?.parentId ? graph.getNode(component.parentId) : undefined
        const setPageId = set?.type === 'COMPONENT_SET' ? graph.pageOf(set.id) : null
        const setPage = setPageId ? graph.getNode(setPageId) : undefined
        if (setPage && setPage.id !== pageId && !setPage.internalOnly) pages.add(setPage.id)
      }
      visit(node.id)
    }
  }
  visit(pageId)
  return [...pages]
}

export function createPageActions(
  ctx: EditorContext,
  drawing: PageDrawing | undefined,
  storeDefaultPageBackground: boolean
) {
  const pageViewportStore = createPageViewportStore(ctx)
  const pageLayouts = createPageLayouts(ctx)
  function getPageCanvasColor(pageId: string) {
    return getPageColor(ctx.graph.getNode(pageId), ctx.state.theme)
  }

  function syncPageColor() {
    ctx.state.pageColor = getPageCanvasColor(ctx.state.currentPageId)
  }

  function setInterfaceTheme(theme: InterfaceTheme) {
    if (ctx.state.theme === theme) return
    ctx.state.theme = theme
    syncPageColor()
    ctx.requestRender()
  }
  syncPageColor()
  ctx.onEditorEvent('graph:replaced', syncPageColor)
  ctx.onEditorEvent('node:updated', (id, changes) => {
    if (id === ctx.state.currentPageId && changes.source) syncPageColor()
  })
  let populationWorkerInstance: ReturnType<typeof createFigPopulationWorker> | undefined
  let populationWorkerGeneration = 0
  let pageSwitchGeneration = 0
  // Off-screen preparations per document, shared by concurrent callers and kept once they
  // succeed. Later edits lay out their own scope, as they do on the page on screen.
  const offscreenPreparations = new WeakMap<SceneGraph, Map<string, Promise<boolean>>>()

  function populationWorker() {
    if (!canUseFigPopulationWorker(ctx.graph)) return null
    populationWorkerInstance ??= createFigPopulationWorker(ctx.graph)
    return populationWorkerInstance
  }

  /** `switchGeneration` is null for a lookup, which no page switch can supersede. */
  async function populatePage(
    pageId: string,
    switchGeneration: number | null,
    signal?: AbortSignal
  ): Promise<boolean | null> {
    throwIfAborted(signal)
    const worker = populationWorker()
    const workerGeneration = populationWorkerGeneration
    const workerResult = worker ? await worker.populate(pageId, signal) : null
    throwIfAborted(signal)
    if (
      workerGeneration !== populationWorkerGeneration ||
      (switchGeneration !== null && switchGeneration !== pageSwitchGeneration)
    ) {
      return null
    }
    if (workerResult !== null) return workerResult
    worker?.terminate()
    populationWorkerInstance = undefined
    if (isReaderPagePending(ctx.graph, pageId)) {
      return recoverReaderPage(ctx.graph, pageId)
    }
    return false
  }

  async function resolvePageFonts(
    pageId: string,
    pageName: string,
    options: PreparePageOptions
  ): Promise<void> {
    const childIds = ctx.graph.getChildren(pageId).map((node) => node.id)
    const toLoad = fontManager.collectFontKeys(ctx.graph, childIds)
    const requirements = collectGraphFontRequirements(ctx.graph, childIds)
    options.onProgress?.({
      phase: 'resolving-fonts',
      detail: pageName,
      completed: 0,
      total: toLoad.length
    })
    fontManager.blockNodesUntilFontsResolve(childIds)
    try {
      let completedFaces = 0
      const loadFace = limitAsync(async ([family, style]: [string, string]) => {
        throwIfAborted(options.signal)
        const result = await ctx.loadFont(family, style, requirements.characters, options.signal)
        throwIfAborted(options.signal)
        completedFaces++
        options.onProgress?.({
          phase: 'resolving-fonts',
          detail: `${family} ${style}`,
          completed: completedFaces,
          total: toLoad.length
        })
        return result
      }, MAX_CONCURRENT_FONT_LOADS)
      const results = await Promise.all(toLoad.map(loadFace))
      throwIfAborted(options.signal)
      const requiredFallbacks = missingGraphFontScripts(requirements)
      options.onProgress?.({
        phase: 'resolving-fallbacks',
        detail: pageName,
        completed: 0,
        total: requiredFallbacks.length
      })
      const fallbacks = await fontManager.ensureFallbackPack(
        requiredFallbacks,
        requirements.characters,
        options.signal
      )
      throwIfAborted(options.signal)
      options.onProgress?.({
        phase: 'resolving-fallbacks',
        detail: pageName,
        completed: requiredFallbacks.length,
        total: requiredFallbacks.length
      })
      const facesReady = results.every((result) => result !== null)
      const fallbacksReady = requiredFallbacks.every(
        (script) => (fallbacks[script]?.length ?? 0) > 0
      )
      if (facesReady && fallbacksReady) {
        for (const node of requirements.nodes) if (node.type === 'TEXT') node.textPicture = null
      }
    } finally {
      fontManager.unblockNodes(childIds)
      ctx.getRenderer()?.invalidateAllPictures()
    }
  }

  async function preparePage(
    pageId: string,
    options: PreparePageOptions = {}
  ): Promise<PreparedPage | null> {
    const page = ctx.graph.getNode(pageId)
    if (page?.type !== 'CANVAS') return null
    const generation = ++pageSwitchGeneration
    throwIfAborted(options.signal)

    options.onProgress?.({ phase: 'populating-page', detail: page.name })
    const populated = await populatePage(pageId, generation, options.signal)
    if (populated === null || generation !== pageSwitchGeneration) return null
    // A file brings in only the variants a page uses; switching a variant, in the panel or in
    // preview, needs the rest of its set, laid out with its fonts, so the pages holding those
    // sets are prepared with this one, and the pages of sets their variants use in turn.
    const seen = new Set([pageId])
    const pending = componentSetPages(ctx.graph, pageId)
    for (let setPageId = pending.shift(); setPageId !== undefined; setPageId = pending.shift()) {
      if (seen.has(setPageId)) continue
      seen.add(setPageId)
      const ready = await preparePageNodes(setPageId)
      throwIfAborted(options.signal)
      if (!ready || generation !== pageSwitchGeneration) return null
      pending.push(...componentSetPages(ctx.graph, setPageId))
    }

    await resolvePageFonts(pageId, page.name, options)
    throwIfAborted(options.signal)
    if (generation !== pageSwitchGeneration) return null
    // A page visited before keeps the layout it got then, unless something it depends on changed.
    if ((ctx.getRenderer() || populated) && !pageLayouts.isCurrent(pageId)) {
      options.onProgress?.({ phase: 'layout', detail: page.name })
      ctx.graph.applyDerivedLayoutDuring(() => computeAllLayouts(ctx.graph, pageId))
      pageLayouts.record(pageId)
    }
    throwIfAborted(options.signal)
    if (generation !== pageSwitchGeneration) return null
    // Frames are drawn at the size layout gives each layer.
    await drawing?.drawPageShaderFrames(pageId, options)
    throwIfAborted(options.signal)
    return generation === pageSwitchGeneration ? { pageId, generation } : null
  }

  function commitPageSwitch(prepared: PreparedPage): boolean {
    if (prepared.generation !== pageSwitchGeneration) return false
    const page = ctx.graph.getNode(prepared.pageId)
    if (page?.type !== 'CANVAS') return false

    pageViewportStore.saveCurrentPageViewport()
    const previousPageId = ctx.state.currentPageId
    ctx.state.currentPageId = prepared.pageId
    ctx.state.enteredContainerId = null
    ctx.setSelectedIds(new Set())
    pageViewportStore.restorePageViewport(prepared.pageId)
    if (previousPageId !== prepared.pageId) {
      ctx.emitEditorEvent('page:changed', prepared.pageId, previousPageId)
    }
    ctx.requestRender()
    return true
  }

  /**
   * Loads a page's layers so they can be searched, without fonts, layout, or switching to
   * it — and without superseding a page switch the user has in progress.
   */
  async function loadPageNodes(pageId: string): Promise<void> {
    if (ctx.graph.getNode(pageId)?.type === 'CANVAS') await populatePage(pageId, null)
  }

  async function prepareOffscreenPage(graph: SceneGraph, page: SceneNode): Promise<boolean> {
    const populated = await populatePage(page.id, null)
    if (populated === null || graph !== ctx.graph) return false
    await resolvePageFonts(page.id, page.name, {})
    if (graph !== ctx.graph) return false
    graph.applyDerivedLayoutDuring(() => computeAllLayouts(graph, page.id))
    return true
  }

  /**
   * Loads a page's layers with their fonts and layout, ready to render, without switching to
   * it or superseding a page switch in progress. False when the document was closed or
   * replaced first. The page on screen already was prepared, when it was shown.
   */
  function preparePageNodes(pageId: string): Promise<boolean> {
    const graph = ctx.graph
    const page = graph.getNode(pageId)
    if (page?.type !== 'CANVAS') return Promise.resolve(false)
    if (pageId === ctx.state.currentPageId) return Promise.resolve(true)
    let preparations = offscreenPreparations.get(graph)
    if (!preparations) {
      preparations = new Map()
      offscreenPreparations.set(graph, preparations)
    }
    const pending = preparations.get(pageId)
    if (pending) return pending
    // A failed or superseded preparation is retried by the next caller.
    const forget = () => preparations.delete(pageId)
    const preparation = prepareOffscreenPage(graph, page).then(
      (ready) => {
        if (!ready) forget()
        return ready
      },
      (error: unknown) => {
        forget()
        throw error
      }
    )
    preparations.set(pageId, preparation)
    return preparation
  }

  async function switchPage(pageId: string, options: SwitchPageOptions = {}): Promise<void> {
    const prepared = await preparePage(pageId, options)
    if (prepared) commitPageSwitch(prepared)
  }

  /** Opens the page before or after the current one in the pages panel, stopping at the ends. */
  async function switchToAdjacentPage(step: 1 | -1): Promise<void> {
    const pages = ctx.graph.getPages()
    const index = pages.findIndex((page) => page.id === ctx.state.currentPageId)
    const next = index + step
    if (index === -1 || next < 0 || next >= pages.length) return
    await switchPage(pages[next].id)
  }

  function clearPageViewports() {
    populationWorkerGeneration++
    pageSwitchGeneration++
    populationWorkerInstance?.terminate()
    populationWorkerInstance = undefined
    pageViewportStore.clearPageViewports()
  }

  function addPage(name?: string) {
    const pages = ctx.graph.getPages()
    const pageName = name ?? `Page ${pages.length + 1}`
    const page = ctx.graph.addPage(pageName)
    if (storeDefaultPageBackground) setDefaultPageBackground(ctx.graph, page, ctx.state.theme)
    void switchPage(page.id)
    return page.id
  }

  async function duplicatePage(pageId: string): Promise<string | undefined> {
    const graph = ctx.graph
    const source = graph.getNode(pageId)
    if (source?.type !== 'CANVAS' || source.internalOnly || source.parentId !== graph.rootId)
      return undefined
    if (isReaderPagePending(graph, pageId)) {
      await loadPageNodes(pageId)
      if (ctx.graph !== graph || graph.getNode(pageId) !== source || ctx.state.readOnly)
        return undefined
      if (isReaderPagePending(graph, pageId)) throw new Error('The page could not be loaded.')
    }
    const index = graph.getNode(graph.rootId)?.childIds.indexOf(pageId) ?? -1
    if (index === -1) return undefined
    const copy = recordEdit(
      ctx,
      {
        label: 'Duplicate page',
        afterRestore: () => {
          if (!graph.getNode(ctx.state.currentPageId)) void switchPage(pageId)
        }
      },
      () =>
        graph.withBufferedEvents(() => {
          const page = graph.cloneTree(pageId, graph.rootId, { name: `${source.name} copy` })
          if (page) graph.insertChildAt(page.id, graph.rootId, index + 1)
          return page
        })
    )
    if (!copy) return undefined
    try {
      await switchPage(copy.id)
    } catch (error) {
      // The copy is already recorded. A navigation failure leaves it available in Pages.
      console.warn('Could not open duplicated page', error)
    }
    return ctx.graph === graph && graph.getNode(copy.id) ? copy.id : undefined
  }

  async function deletePage(pageId: string): Promise<boolean> {
    const graph = ctx.graph
    const initialPages = graph.getPages()
    const page = initialPages.find((candidate) => candidate.id === pageId)
    if (!page || initialPages.length <= 1 || ctx.state.readOnly) return false
    const stillEditable = () =>
      ctx.graph === graph &&
      !ctx.state.readOnly &&
      graph.getNode(pageId) === page &&
      !page.internalOnly &&
      page.parentId === graph.rootId &&
      graph.getPages().length > 1

    // Load real layers before taking an undo snapshot of a deferred .fig page.
    if (isReaderPagePending(graph, pageId)) {
      await loadPageNodes(pageId)
      if (!stillEditable()) return false
      if (isReaderPagePending(graph, pageId)) throw new Error('The page could not be loaded.')
    }

    const pages = graph.getPages()
    const index = pages.indexOf(page)
    let fallbackId = ctx.state.currentPageId
    if (fallbackId === pageId) {
      fallbackId = (pages[index + 1] ?? pages[index - 1]).id
      if (!(await preparePage(fallbackId)) || !stillEditable()) return false
    }
    const siblings = graph.getNode(graph.rootId)?.childIds ?? []
    const siblingIndex = siblings.indexOf(pageId)
    if (siblingIndex === -1) return false
    const previousSibling = siblings[siblingIndex - 1]
    const nextSibling = siblings[siblingIndex + 1]

    let displacedTo: string | undefined
    let viewport: ViewportTransform | undefined
    const switchNow = (id: string) =>
      commitPageSwitch({ pageId: id, generation: ++pageSwitchGeneration })
    const finishDeletion = () => {
      displacedTo = undefined
      if (ctx.state.currentPageId === pageId) {
        const remaining = graph.getPages()
        const next = remaining.find((candidate) => candidate.id === fallbackId) ?? remaining.at(0)
        if (next && switchNow(next.id)) displacedTo = next.id
      }
      viewport = pageViewportStore.deletePageViewport(pageId)
    }

    recordEdit(
      ctx,
      {
        label: 'Delete page',
        pageId,
        preserveRootOrder: true,
        afterRestore: () => {
          if (!graph.getNode(pageId)) {
            finishDeletion()
            return
          }
          const liveSiblings = graph.getNode(graph.rootId)?.childIds ?? []
          const beforeNext = liveSiblings.indexOf(nextSibling)
          const afterPrevious = liveSiblings.indexOf(previousSibling) + 1
          const position = beforeNext !== -1 ? beforeNext : afterPrevious || siblingIndex
          if (liveSiblings[position] !== pageId) graph.insertChildAt(pageId, graph.rootId, position)
          if (viewport) pageViewportStore.setPageViewport(pageId, viewport)
          if (ctx.state.currentPageId === displacedTo) switchNow(pageId)
        }
      },
      () => graph.deleteNode(pageId)
    )
    finishDeletion()
    return true
  }

  function movePage(pageId: string, index: number) {
    const pages = ctx.graph.getPages()
    const currentIndex = pages.findIndex((page) => page.id === pageId)
    if (currentIndex === -1) return

    const nextIndex = Math.max(0, Math.min(index, pages.length - 1))
    if (nextIndex === currentIndex) return

    const root = ctx.graph.getNode(ctx.graph.rootId)
    const siblingIndex = root?.childIds.indexOf(pages[nextIndex].id) ?? -1
    if (siblingIndex >= 0) {
      recordEdit(ctx, { label: 'Reorder pages', preserveSelection: true }, () =>
        ctx.graph.insertChildAt(pageId, ctx.graph.rootId, siblingIndex)
      )
    }
  }

  function renamePage(pageId: string, name: string) {
    ctx.graph.updateNode(pageId, { name })
  }

  function setPageColor(color: Color) {
    const page = ctx.graph.getNode(ctx.state.currentPageId)
    if (!page) return
    setPageBackgrounds(ctx.graph, page, [
      { type: 'SOLID', color: { ...color }, opacity: 1, visible: true, blendMode: 'NORMAL' }
    ])
    syncPageColor()
    ctx.requestRender()
  }

  /** Advances whenever a page switch starts, so a caller can tell it was overtaken. */
  function pageSwitchCount(): number {
    return pageSwitchGeneration
  }

  return {
    loadPageNodes,
    preparePageNodes,
    pageSwitchCount,
    preparePage,
    commitPageSwitch,
    switchPage,
    switchToNextPage: () => switchToAdjacentPage(1),
    switchToPreviousPage: () => switchToAdjacentPage(-1),
    addPage,
    duplicatePage,
    deletePage,
    movePage,
    renamePage,
    getPageCanvasColor,
    setInterfaceTheme,
    setPageColor,
    clearPageViewports
  }
}
