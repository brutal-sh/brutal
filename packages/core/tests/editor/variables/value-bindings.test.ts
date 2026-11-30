import { expect, test } from 'bun:test'

import { expectDefined } from '#core-tests/helpers/assert'

import { createEditor } from '@open-pencil/core'
import { SceneGraph } from '@open-pencil/scene-graph'
import { setInstanceOverride } from '@open-pencil/scene-graph/instances/overrides'

import { withTextMeasurer } from '#core/layout/text-measurement'

function boundText() {
  const graph = new SceneGraph()
  const copy = graph.createCollection('Copy')
  const french = graph.createMode(copy.id, 'French') ?? ''
  const label = graph.createVariable('Button/Label', 'STRING', copy.id, 'Save')
  label.valuesByMode[french] = 'Enregistrer'
  const shown = graph.createVariable('Button/Shown', 'BOOLEAN', copy.id, true)
  shown.valuesByMode[french] = false
  const page = graph.getPages()[0].id
  const text = graph.createNode('TEXT', page, {
    text: 'Save',
    boundVariables: { text: label.id, visible: shown.id }
  })
  return { editor: createEditor({ graph }), copy, french, label, text }
}

test('text bound to a variable follows an edited value and its undo', () => {
  const { editor, copy, label, text } = boundText()

  editor.updateVariableValue(label.id, copy.defaultModeId, 'Save changes')
  expect(text.text).toBe('Save changes')

  editor.undo.undo()
  expect(text.text).toBe('Save')
})

test('binding and undo keep rendered text and auto-width geometry together', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const copy = graph.createCollection('Copy')
  const label = graph.createVariable('Label', 'STRING', copy.id, 'Long label')
  const text = graph.createNode('TEXT', page, {
    text: 'Short',
    width: 50,
    height: 20,
    textAutoResize: 'WIDTH_AND_HEIGHT'
  })
  const row = graph.createNode('FRAME', page, {
    layoutMode: 'HORIZONTAL',
    primaryAxisSizing: 'HUG'
  })
  const nested = graph.createNode('TEXT', row.id, {
    text: 'Short',
    width: 50,
    height: 20,
    textAutoResize: 'WIDTH_AND_HEIGHT',
    boundVariables: { text: label.id }
  })
  const fixed = graph.createNode('TEXT', page, {
    text: 'Short',
    width: 60,
    height: 25,
    boundVariables: { text: label.id }
  })
  const editor = createEditor({ graph })

  withTextMeasurer(
    (node) => ({ width: node.text.length * 10, height: 20 }),
    () => {
      editor.bindVariable(text.id, 'text', label.id)
      expect(text).toMatchObject({ text: 'Long label', width: 100 })
      editor.undo.undo()
      expect(text).toMatchObject({ text: 'Short', width: 50, boundVariables: {} })
      expect(text.boundVariables.text).toBeUndefined()
      editor.undo.redo()
      expect(text).toMatchObject({ text: 'Long label', width: 100 })
      expect(text.boundVariables.text).toBe(label.id)

      editor.updateVariableValue(label.id, copy.defaultModeId, 'Updated label')
      expect(text).toMatchObject({ text: 'Updated label', width: 130 })
      expect(nested).toMatchObject({ text: 'Updated label', width: 130 })
      expect(row.width).toBe(130)
      expect(fixed).toMatchObject({ text: 'Updated label', width: 60, height: 25 })
      editor.undo.undo()
      expect(text).toMatchObject({ text: 'Long label', width: 100 })
    }
  )
})

test('bound text and visibility follow the mode the collection shows', () => {
  const { editor, copy, french, text } = boundText()

  editor.setActiveMode(copy.id, french)

  expect(text.text).toBe('Enregistrer')
  expect(text.visible).toBe(false)
})

test('bound text follows a mode set on the layer', () => {
  const { editor, copy, french, text } = boundText()

  editor.updateNodeWithUndo(text.id, { variableModes: { [copy.id]: french } }, 'Set mode')

  expect(text.text).toBe('Enregistrer')
})

test('text and visibility an instance overrides keep their own values', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const copy = graph.createCollection('Copy')
  const label = graph.createVariable('Label', 'STRING', copy.id, 'Save')
  const shown = graph.createVariable('Shown', 'BOOLEAN', copy.id, true)
  const button = graph.createNode('COMPONENT', page)
  graph.createNode('TEXT', button.id, {
    text: 'Save',
    boundVariables: { text: label.id, visible: shown.id }
  })
  const placed = expectDefined(graph.createInstance(button.id, page))
  const layer = expectDefined(graph.getNode(placed.childIds[0]))
  const editor = createEditor({ graph })

  // Typing in the layer records its text as the instance's own, as the text editor does.
  setInstanceOverride(placed.instanceOverrides, placed.id, layer.id, 'text', 'Keep')
  graph.updateNode(layer.id, { text: 'Keep' })
  editor.toggleNodeVisibility(layer.id)

  editor.updateVariableValue(label.id, copy.defaultModeId, 'Save changes')
  editor.updateVariableValue(shown.id, copy.defaultModeId, true)

  expect(layer.text).toBe('Keep')
  expect(layer.visible).toBe(false)
})
