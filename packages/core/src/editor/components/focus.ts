import type { SceneNode } from '@open-pencil/scene-graph'
import { isInstanceDefinition } from '@open-pencil/scene-graph/instances'

import type { EditorContext } from '#core/editor/types'
import { createViewportActions } from '#core/editor/viewport'

type SwitchPage = (pageId: string) => Promise<void>

export function createComponentFocusActions(ctx: EditorContext) {
  const { centerOn } = createViewportActions(ctx)

  function pageOf(node: SceneNode | undefined) {
    while (node && node.type !== 'CANVAS') {
      node = node.parentId ? ctx.graph.getNode(node.parentId) : undefined
    }
    return node?.id
  }

  async function focusComponent(componentId: string, switchPage: SwitchPage) {
    const graph = ctx.graph
    const component = graph.getNode(componentId)
    if (component?.type !== 'COMPONENT_SET' && !isInstanceDefinition(component)) return false

    const pageId = pageOf(component)
    if (!pageId) return false
    if (pageId !== ctx.state.currentPageId) await switchPage(pageId)
    const focused = graph.getNode(componentId)
    if (
      graph !== ctx.graph ||
      ctx.state.currentPageId !== pageId ||
      focused?.type !== component.type ||
      pageOf(focused) !== pageId
    )
      return false

    ctx.setSelectedIds(new Set([componentId]))
    const abs = graph.getAbsolutePosition(componentId)
    centerOn(abs.x + focused.width / 2, abs.y + focused.height / 2)
    ctx.requestRender()
    return true
  }

  async function goToMainComponent(selectedNode: SceneNode | undefined, switchPage: SwitchPage) {
    if (selectedNode?.type !== 'INSTANCE' || !selectedNode.componentId) return
    const graph = ctx.graph
    const main = graph.getMainComponent(selectedNode.id)
    if (!main) return
    const { currentPageId, panX, panY, zoom } = ctx.state
    const origin = {
      instanceId: selectedNode.id,
      mainId: main.id,
      pageId: currentPageId,
      panX,
      panY,
      zoom
    }
    if ((await focusComponent(main.id, switchPage)) && graph === ctx.graph) {
      ctx.state.componentReturn = origin
    }
  }

  function dismissComponentReturn() {
    ctx.state.componentReturn = null
  }

  async function returnToComponentInstance(switchPage: SwitchPage) {
    const origin = ctx.state.componentReturn
    dismissComponentReturn()
    if (!origin || !ctx.state.selectedIds.has(origin.mainId)) return
    const graph = ctx.graph
    const canReturn = () => {
      const instance = graph.getNode(origin.instanceId)
      return (
        graph === ctx.graph &&
        instance?.type === 'INSTANCE' &&
        pageOf(instance) === origin.pageId &&
        graph.getMainComponent(instance.id)?.id === origin.mainId
      )
    }
    if (!canReturn()) return
    if (ctx.state.currentPageId !== origin.pageId) await switchPage(origin.pageId)
    if (ctx.state.currentPageId !== origin.pageId || !canReturn()) return

    const { width, height } = ctx.getViewportSize()
    centerOn(
      (width / 2 - origin.panX) / origin.zoom,
      (height / 2 - origin.panY) / origin.zoom,
      origin.zoom
    )
    ctx.setSelectedIds(new Set([origin.instanceId]))
    ctx.requestRender()
  }

  ctx.onEditorEvent('graph:replaced', dismissComponentReturn)
  return { focusComponent, goToMainComponent, returnToComponentInstance, dismissComponentReturn }
}
