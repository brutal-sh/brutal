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

  function selectedPages(graph: SceneGraph, pageIds: readonly string[]): SceneNode[] {
    const ids = new Set(pageIds)
    const pages = graph.getPages().filter((page) => ids.has(page.id))
    return pages.length === ids.size ? pages : []
  }

  function pagesStillEditable(graph: SceneGraph, pages: readonly SceneNode[]): boolean {
    return (
      ctx.graph === graph &&
      !ctx.state.readOnly &&
      pages.every(
        (page) =>
          graph.getNode(page.id) === page && page.parentId === graph.rootId && !page.internalOnly
      )
    )
  }

  async function loadDeferredPages(
    graph: SceneGraph,
    pages: readonly SceneNode[]
  ): Promise<boolean> {
    for (const page of pages) {
      if (!isReaderPagePending(graph, page.id)) continue
      await loadPageNodes(page.id)
      if (!pagesStillEditable(graph, pages)) return false
      if (isReaderPagePending(graph, page.id)) throw new Error('The page could not be loaded.')
    }
    return pagesStillEditable(graph, pages)
  }

  async function duplicatePages(pageIds: readonly string[], openCopy = false): Promise<string[]> {
    const graph = ctx.graph
    const sources = selectedPages(graph, pageIds)
    if (!sources.length || !pagesStillEditable(graph, sources)) return []
    if (sources.some((page) => isReaderPagePending(graph, page.id))) {
      if (!(await loadDeferredPages(graph, sources))) return []
    }

    const copies = new Map<string, string>()
    recordEdit(
      ctx,
      {
        label: openCopy ? 'Duplicate page' : 'Duplicate pages',
        ownStep: !openCopy,
        afterRestore: () => {
          if (graph.getNode(ctx.state.currentPageId)) return
          const sourceId = copies.get(ctx.state.currentPageId)
          if (sourceId) void switchPage(sourceId)
        }
      },
      () =>
        graph.withBufferedEvents(() => {
          try {
            for (const source of sources) {
              const copy = graph.cloneTree(source.id, graph.rootId, { name: `${source.name} copy` })
              if (!copy) throw new Error('The page could not be duplicated.')
              copies.set(copy.id, source.id)
              const index = graph.getNode(graph.rootId)?.childIds.indexOf(source.id) ?? -1
              graph.insertChildAt(copy.id, graph.rootId, index + 1)
            }
          } catch (error) {
            for (const id of copies.keys()) graph.deleteNode(id)
            throw error
          }
        })
    )
    const ids = [...copies.keys()]
    if (openCopy && ids[0]) {
      try {
        await switchPage(ids[0])
      } catch (error) {
        // The copy is already recorded and remains available in Pages.
        console.warn('Could not open duplicated page', error)
      }
    }
    return ctx.graph === graph ? ids.filter((id) => graph.getNode(id)) : []
  }

  async function duplicatePage(pageId: string): Promise<string | undefined> {
    const [copyId] = await duplicatePages([pageId], true)
    return copyId
  }

  async function deletePages(pageIds: readonly string[]): Promise<boolean> {
    const graph = ctx.graph
    const pages = selectedPages(graph, pageIds)
    if (
      !pages.length ||
      pages.length >= graph.getPages().length ||
      !pagesStillEditable(graph, pages)
    )
      return false

    // Load real layers before taking an undo snapshot of deferred .fig pages.
    if (pages.some((page) => isReaderPagePending(graph, page.id))) {
      if (!(await loadDeferredPages(graph, pages))) return false
    }

    const ids = new Set(pages.map((page) => page.id))
    const allPages = graph.getPages()
    const activeId = ctx.state.currentPageId
    let fallbackId: string | undefined
    if (ids.has(activeId)) {
      const index = allPages.findIndex((page) => page.id === activeId)
      const fallback =
        allPages.find((page, position) => position > index && !ids.has(page.id)) ??
        allPages.findLast((page, position) => position < index && !ids.has(page.id))
      if (!fallback || !(await preparePage(fallback.id))) return false
      if (!pagesStillEditable(graph, pages) || graph.getNode(fallback.id) !== fallback) return false
      fallbackId = fallback.id
    }

    if (ids.size >= graph.getPages().length) return false
    const siblings = [...(graph.getNode(graph.rootId)?.childIds ?? [])]
    const positions = siblings.flatMap((id, index) => (ids.has(id) ? [{ id, index }] : []))
    const viewports = new Map<string, ViewportTransform>()
    let displaced: { from: string; to: string } | undefined
    const switchNow = (id: string) =>
      commitPageSwitch({ pageId: id, generation: ++pageSwitchGeneration })

    const finishDeletion = () => {
      displaced = undefined
      if (ids.has(ctx.state.currentPageId)) {
        const previous = ctx.state.currentPageId
        const remaining = graph.getPages()
        const next = remaining.find((page) => page.id === fallbackId) ?? remaining.at(0)
        if (next && switchNow(next.id)) displaced = { from: previous, to: next.id }
      }
      viewports.clear()
      for (const id of ids) {
        const viewport = pageViewportStore.deletePageViewport(id)
        if (viewport) viewports.set(id, viewport)
      }
    }

    const restoreDeletedPages = () => {
      if (pages.some((page) => !graph.getNode(page.id))) {
        finishDeletion()
        return
      }
      for (const { id, index } of positions) {
        const live = graph.getNode(graph.rootId)?.childIds ?? []
        const next = siblings
          .slice(index + 1)
          .find((sibling) => !ids.has(sibling) && live.includes(sibling))
        const beforeNext = next ? live.indexOf(next) : -1
        const previous = siblings.slice(0, index).findLast((sibling) => live.includes(sibling))
        const afterPrevious = previous ? live.indexOf(previous) + 1 : index
        const position = beforeNext === -1 ? afterPrevious : beforeNext
        const currentIndex = live.indexOf(id)
        const target = currentIndex < position ? position - 1 : position
        if (currentIndex !== target) graph.insertChildAt(id, graph.rootId, target)
        const viewport = viewports.get(id)
        if (viewport) pageViewportStore.setPageViewport(id, viewport)
      }
      if (displaced && ctx.state.currentPageId === displaced.to) switchNow(displaced.from)
    }

    recordEdit(
      ctx,
      {
        label: ids.size === 1 ? 'Delete page' : 'Delete pages',
        pageId: pages[0].id,
        ownStep: ids.size > 1,
        preserveRootOrder: true,
        afterRestore: restoreDeletedPages
      },
      () =>
        graph.withBufferedEvents(() => {
          for (const id of ids) graph.deleteNode(id)
        })
    )
    finishDeletion()
    return true
  }

  function deletePage(pageId: string): Promise<boolean> {
    return deletePages([pageId])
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
    duplicatePages: (pageIds: readonly string[]) => duplicatePages(pageIds),
    deletePage,
    deletePages,
    movePage,
    renamePage,
    getPageCanvasColor,
    setInterfaceTheme,
    setPageColor,
    clearPageViewports
  }
}
