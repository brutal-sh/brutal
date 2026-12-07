import { expect, test, useIsolatedEditorSetupWithClear } from '#tests/e2e/fixtures'
import { propertySection } from '#tests/helpers/properties'

const editor = useIsolatedEditorSetupWithClear()

function readRectangle(id?: string) {
  return editor.page.evaluate((wanted) => {
    const store = window.openPencil?.getStore?.()
    const nodeId = wanted ?? [...(store?.state.selectedIds ?? [])][0]
    const node = nodeId && store?.graph.getNode(nodeId)
    if (!node) throw new Error('Expected the Scale test rectangle')
    return { id: node.id, x: node.x, y: node.y, width: node.width, height: node.height }
  }, id)
}

async function startFromTopLeft() {
  await editor.page.keyboard.press('k')
  const scale = propertySection(editor.page, 'Scale')
  const anchor = scale.getByRole('combobox', { name: 'Anchor' })
  await anchor.press('Space')
  await editor.page.keyboard.press('Home')
  await editor.page.keyboard.press('Enter')
  await expect(anchor).toHaveText('Top left')
  return scale
}

test('applies an anchored numeric scale by keyboard and undoes it in one step', async () => {
  await editor.canvas.drawRect(140, 180, 120, 72)
  const original = await readRectangle()
  const scale = await startFromTopLeft()
  const factor = scale.getByRole('textbox', { name: 'Scale factor' })
  await factor.fill('0%')
  await factor.press('Enter')
  await expect(factor).toBeFocused()
  await expect(factor).toHaveAttribute('aria-invalid', 'true')
  expect(await readRectangle(original.id)).toEqual(original)

  await factor.fill('200%')
  await factor.press('Enter')
  await expect(scale).toBeHidden()
  expect(await readRectangle(original.id)).toEqual({ ...original, width: 240, height: 144 })
  await editor.page.keyboard.press('ControlOrMeta+z')
  expect(await readRectangle(original.id)).toEqual(original)
})

test('applies proportional dimensions only in Scale mode', async () => {
  await editor.canvas.drawRect(140, 180, 120, 72)
  const original = await readRectangle()
  const layout = propertySection(editor.page, 'Layout')
  const scale = await startFromTopLeft()
  const width = scale.getByRole('spinbutton', { name: 'Width', exact: true })
  const height = scale.getByRole('spinbutton', { name: 'Height', exact: true })
  await expect(layout.getByRole('spinbutton', { name: 'Width', exact: true })).toBeHidden()

  await width.dblclick()
  await width.fill('0')
  await width.press('Enter')
  await expect(scale.getByRole('alert')).toBeVisible()
  expect(await readRectangle(original.id)).toEqual(original)

  await width.dblclick()
  await width.fill('240')
  await width.press('Enter')
  await expect(height).toHaveAttribute('aria-valuenow', '144')
  expect(await readRectangle(original.id)).toEqual({ ...original, width: 240, height: 144 })

  await editor.page.keyboard.press('ControlOrMeta+z')
  expect(await readRectangle(original.id)).toEqual(original)
  await editor.canvas.click(180, 200)
  await startFromTopLeft()
  await height.dblclick()
  await height.fill('144')
  await height.press('Enter')
  expect(await readRectangle(original.id)).toEqual({ ...original, width: 240, height: 144 })

  await editor.page.keyboard.press('ControlOrMeta+z')
  expect(await readRectangle(original.id)).toEqual(original)
  await editor.canvas.click(180, 200)
  await editor.page.keyboard.press('v')
  const moveWidth = layout.getByRole('spinbutton', { name: 'Width', exact: true })
  await moveWidth.dblclick()
  await moveWidth.fill('240')
  await moveWidth.press('Enter')
  expect(await readRectangle(original.id)).toEqual({ ...original, width: 240 })
})
