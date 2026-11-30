import type { Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import { shapeWithTextLabel } from '@open-pencil/scene-graph/generated'

/** Typography applies to text layers and the editable labels on selected shapes. */
export function typographyTargets(editor: Editor, nodes: readonly SceneNode[]): SceneNode[] {
  return nodes.flatMap((node) => {
    if (node.type === 'TEXT') return [node]
    const label = shapeWithTextLabel(editor.graph, node)
    return label ? [label] : []
  })
}

/** Align the text being edited, or the selected text layers when the canvas has focus. */
export function setTextAlignment(
  editor: Editor,
  alignment: SceneNode['textAlignHorizontal'],
  targets?: readonly SceneNode[]
) {
  if (editor.state.readOnly) return
  const editingId = editor.state.editingTextId
  const editing = editingId ? editor.graph.getNode(editingId) : null
  const nodes =
    targets ?? (editing ? [editing] : typographyTargets(editor, editor.getSelectedNodes()))
  const changes = nodes.filter((node) => node.textAlignHorizontal !== alignment)
  if (changes.length === 0) return

  const label = 'Change text alignment'
  function apply() {
    editor.undo.runBatch(label, () => {
      for (const node of changes) {
        editor.updateNodeWithUndo(node.id, { textAlignHorizontal: alignment }, label)
      }
    })
  }

  // Finish any pending typing step and rebuild the active paragraph with its caret intact.
  if (changes.some((node) => node.id === editingId)) editor.runTextEditStep(apply)
  else apply()
}
