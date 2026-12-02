import type { Editor } from '@open-pencil/core'
import type { ViewportTransform } from '@open-pencil/core/geometry'

import type { EditorPreparationController } from '@/app/editor/preparation/controller'
import { pageProgressUnit, type EditorPreparationHandle } from '@/app/editor/preparation/types'
import type { AppEditorState } from '@/app/editor/session/types'
import { notificationMessages } from '@/app/i18n/notifications'
import { toast } from '@/app/shell/ui'
import { IS_BROWSER } from '@/constants'

export function createPagePresentation(
  editor: Editor,
  state: AppEditorState,
  preparationController: EditorPreparationController,
  setViewportSize: (width: number, height: number) => void
) {
  let viewportFitPreparationId: number | null = null

  function prepareCanvasFrame(width: number, height: number): boolean {
    const preparation = state.preparation
    if (preparation === null || preparation.id !== viewportFitPreparationId) return true
    if (width <= 0 || height <= 0) return false

    viewportFitPreparationId = null
    setViewportSize(width, height)
    editor.zoomToFit()
    return true
  }

  function requestViewportFit(preparationId: number) {
    if (IS_BROWSER) viewportFitPreparationId = preparationId
    else editor.zoomToFit()
  }

  function clearViewportFit(preparationId: number) {
    if (viewportFitPreparationId === preparationId) viewportFitPreparationId = null
  }

  function prepareViewport(
    preparationId: number,
    viewport?: ViewportTransform,
    fitToViewport = false
  ) {
    if (viewport) {
      editor.setZoomAroundPoint(viewport.zoom, 0, 0)
      editor.pan(viewport.panX - state.panX, viewport.panY - state.panY)
    } else if (fitToViewport) requestViewportFit(preparationId)
  }

  async function switchPage(
    pageId: string,
    options: {
      preparation?: EditorPreparationHandle
      fitToViewport?: boolean
      viewport?: ViewportTransform
      onProgress?: NonNullable<Parameters<typeof editor.switchPage>[1]>['onProgress']
    } = {}
  ) {
    const page = editor.graph.getNode(pageId)
    const preparation =
      options.preparation ??
      preparationController.begin({
        kind: 'page-switch',
        phase: 'populating-page',
        subject: page?.name ?? null
      })
    const ownsPreparation = options.preparation === undefined
    let succeeded = false
    try {
      const prepared = await editor.preparePage(pageId, {
        signal: preparation.signal,
        onProgress: (progress) => {
          options.onProgress?.(progress)
          preparation.update({
            ...progress,
            unit: pageProgressUnit(progress.phase)
          })
        }
      })
      preparation.signal.throwIfAborted()
      if (prepared) {
        editor.commitPageSwitch(prepared)
        // A cold or backgrounded tab can finish preparation before its canvas is sized.
        prepareViewport(preparation.id, options.viewport, options.fitToViewport)
        preparation.update({ phase: 'preparing-render', detail: page?.name ?? null })
        await preparationController.waitForPresentation(preparation.id, editor.state.sceneVersion)
        preparation.signal.throwIfAborted()
      }
      succeeded = true
    } catch (error) {
      if (preparation.signal.aborted) {
        // Another switch took over; its page is the one to show, so this one ends quietly.
        // A caller's own preparation reports its cancellation itself.
        if (ownsPreparation) return
        throw error
      }
      if (ownsPreparation) {
        const presentationTimedOut =
          error instanceof Error && error.message === 'The operation was timed out'
        preparation.fail({
          code: presentationTimedOut ? 'render-failed' : 'layout-failed',
          message: error instanceof Error ? error.message : String(error),
          retryable: true
        })
        if (presentationTimedOut) {
          toast.error(
            notificationMessages.get().operationFailed({
              error: error instanceof Error ? error.message : String(error)
            })
          )
        }
      }
      throw error
    } finally {
      clearViewportFit(preparation.id)
      if (ownsPreparation && succeeded) preparation.complete()
    }
  }

  return { prepareCanvasFrame, switchPage }
}
