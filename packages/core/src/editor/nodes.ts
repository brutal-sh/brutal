import { pick } from 'es-toolkit/object'

import type { SceneNode } from '@open-pencil/scene-graph'
import { findInstanceAncestor, recordInstanceOverride } from '@open-pencil/scene-graph/instances'
import { cloneInstanceOverrideState } from '@open-pencil/scene-graph/instances/overrides'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  readPluginData,
  withPluginData
} from '@open-pencil/scene-graph/plugin-data'
import { scriptChangedFields, SCRIPT_INPUT_BINDING_PREFIX } from '@open-pencil/scene-graph/scripts'
import { styleDetachmentChanges } from '@open-pencil/scene-graph/shared-styles'

import { textAutoResizeChanges } from '#core/layout/text-auto-resize'
import { reconcileVariableLayouts } from '#core/layout/variables'

import { applyBoundVisibilityEdit, bindsVisibility } from './components/authoring/visibility-edit'
import { createLayoutModeActions } from './layout-mode'
import { createNodePreviewActions } from './node-preview'
import { createNudgeActions } from './nudge'
import { createScaleActions } from './scale'
import { refitGroupsAroundLayers } from './structure/group/bounds'
import { pathTextEditChanges } from './text/path-edit'
import type { EditorContext } from './types'
import { createVariableBindingActions } from './variable-bindings'

export function opacityFromBuffer(buffer: string): number {
  if (buffer === '0') return 1
  if (!/^\d+$/.test(buffer)) return 1
  const n = Number.parseInt(buffer, 10)
  if (!Number.isFinite(n)) return 1
  const percent = buffer.length === 1 ? n * 10 : n
  return Math.min(100, Math.max(0, percent)) / 100
}

function nodeOverrideFields(node: SceneNode, changes: Partial<SceneNode>) {
  const scriptFields = scriptChangedFields(node, changes)
  let fields = Object.keys(changes)
  if (scriptFields.includes('script/inputs') && changes.boundVariables) {
    const next = changes.boundVariables
    const keys = new Set([...Object.keys(node.boundVariables), ...Object.keys(next)])
    if (
      [...keys].every(
        (field) =>
          field.startsWith(SCRIPT_INPUT_BINDING_PREFIX) ||
          node.boundVariables[field] === next[field]
      )
    )
      fields = fields.filter((field) => field !== 'boundVariables')
  }
  return [...fields, ...scriptFields]
}

export function createNodeActions(ctx: EditorContext) {
  // Function declarations below are hoisted, so the preview can wrap updateNode here.
  const previewActions = createNodePreviewActions(ctx, updateNode)
  const layoutModeActions = createLayoutModeActions(ctx, previewActions.beginNodePreview)
  const nudgeActions = createNudgeActions(ctx)
  const scaleActions = createScaleActions(ctx, previewActions.beginNodePreview, updateNode)
  const variableBindingActions = createVariableBindingActions(ctx)

  function runChangedLayout(id: string, changes: Partial<SceneNode>) {
    // A layer's modes reach the layers inside it.
    if (changes.variableModes) reconcileVariableLayouts(ctx.graph, { subtrees: [id] })
    if (changes.visible !== undefined) refitGroupsAroundLayers(ctx, [id])
    ctx.runLayoutForNode(id)
  }

  function prepareNodeChanges(node: SceneNode, changes: Partial<SceneNode>) {
    const libraryFont = readPluginData(node.pluginData, OPEN_PENCIL_PLUGIN_DATA.penLibraryFontScope)
    const authored =
      node.type === 'TEXT' && changes.fontFamily !== undefined && libraryFont
        ? {
            ...changes,
            pluginData: withPluginData(
              changes.pluginData ?? node.pluginData,
              OPEN_PENCIL_PLUGIN_DATA.penLibraryFontScope,
              ''
            )
          }
        : changes
    // Path-text reflow wins over auto-resize's glyph clear.
    return styleDetachmentChanges(node, {
      ...authored,
      ...textAutoResizeChanges(node, authored, ctx.graph),
      ...pathTextEditChanges(node, authored)
    })
  }

  function updateNode(id: string, changes: Partial<SceneNode>) {
    const node = ctx.graph.getNode(id)
    if (!node) return
    const nextChanges = prepareNodeChanges(node, changes)
    const fields = nodeOverrideFields(node, nextChanges)
    ctx.graph.updateNode(id, nextChanges)
    recordInstanceOverride(ctx.graph, id, fields)
    runChangedLayout(id, nextChanges)
  }

  function updateNodeWithUndo(id: string, changes: Partial<SceneNode>, label = 'Update') {
    const node = ctx.graph.getNode(id)
    if (!node) return
    // A layer a boolean property shows or hides sets the property too, in the same undo step.
    // It takes the value even where the layer already shows it, so the two agree.
    const visible = changes.visible
    if (visible !== undefined && bindsVisibility(node)) {
      ctx.undo.runBatch(label, () => {
        recordNodeUpdate(node, changes, label)
        applyBoundVisibilityEdit(ctx, id, visible)
      })
      return
    }
    recordNodeUpdate(node, changes, label)
  }

  function recordNodeUpdate(node: SceneNode, changes: Partial<SceneNode>, label: string) {
    const { id } = node
    const nextChanges = prepareNodeChanges(node, changes)
    const owner = findInstanceAncestor(ctx.graph, id)
    const previousOverrides = owner
      ? cloneInstanceOverrideState(owner.instanceOverrides)
      : undefined
    const previous = pick(
      node,
      Object.keys(nextChanges) as (keyof SceneNode)[]
    ) as Partial<SceneNode>
    const fields = nodeOverrideFields(node, nextChanges)
    ctx.graph.updateNode(id, nextChanges)
    recordInstanceOverride(ctx.graph, id, fields)
    runChangedLayout(id, nextChanges)
    ctx.undo.push({
      label,
      forward: () => {
        ctx.graph.updateNode(id, nextChanges)
        recordInstanceOverride(ctx.graph, id, fields)
        runChangedLayout(id, nextChanges)
      },
      inverse: () => {
        ctx.graph.updateNode(id, previous)
        if (owner && previousOverrides)
          ctx.graph.updateNode(owner.id, {
            instanceOverrides: cloneInstanceOverrideState(previousOverrides)
          })
        runChangedLayout(id, nextChanges)
      }
    })
    ctx.requestRender()
  }

  function setOpacity(opacity: number, coalesceKey?: string) {
    if (!Number.isFinite(opacity)) return
    const clamped = Math.max(0, Math.min(1, opacity))
    const ids = [...ctx.state.selectedIds]
    if (ids.length === 0) return
    const targets = ids.map((id) => ctx.graph.getNode(id)).filter((n): n is SceneNode => n != null)
    const changed = targets.filter((t) => t.opacity !== clamped)
    if (changed.length === 0) return
    ctx.undo.runBatch(
      'Set opacity',
      () => {
        for (const target of changed) {
          updateNodeWithUndo(target.id, { opacity: clamped }, 'Set opacity')
        }
      },
      coalesceKey
    )
  }

  return {
    updateNode,
    ...previewActions,
    ...scaleActions,
    updateNodeWithUndo,
    setOpacity,
    ...layoutModeActions,
    ...variableBindingActions,
    ...nudgeActions
  }
}
