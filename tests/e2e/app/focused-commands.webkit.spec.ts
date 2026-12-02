import type { EditorCommandId } from '@open-pencil/vue/editor/commands'

import type { runFocusedCommand } from '@/app/shell/commands/focused'

import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'
import { openAppMenu } from '#tests/helpers/menu'
import { getSelectedNode } from '#tests/helpers/store'

const editor = useEditorSetup()

type FocusedCommands = { runFocusedCommand: typeof runFocusedCommand }

/** Runs a command as the native menu does, and returns the commands that reached the editor. */
function runAsNativeMenu(id: EditorCommandId): Promise<string[]> {
  return editor.page.evaluate(async (id) => {
    const modulePath = '/src/app/shell/commands/focused.ts'
    const commands: FocusedCommands = await import(modulePath)
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const ran: string[] = []
    commands.runFocusedCommand(store, (command) => ran.push(command), id)
    return ran
  }, id)
}

async function focusTextField(value: string) {
  await editor.page.evaluate((value) => {
    const field = document.createElement('input')
    field.dataset.testId = 'focused-command-field'
    field.value = value
    document.body.append(field)
  }, value)
  const field = editor.page.getByTestId('focused-command-field')
  await field.focus()
  return field
}

test.afterEach(async () => {
  await editor.page.evaluate(() =>
    document.querySelector('[data-test-id="focused-command-field"]')?.remove()
  )
})

test('Select All and Undo from the menu edit a focused text field', async () => {
  const field = await focusTextField('')
  await field.pressSequentially('hello world')

  expect(await runAsNativeMenu('selection.selectAll')).toEqual([])
  expect(
    await field.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd])
  ).toEqual([0, 11])

  expect(await runAsNativeMenu('edit.undo')).toEqual([])
  await expect(field).toHaveValue('')
  expect(await runAsNativeMenu('edit.redo')).toEqual([])
  await expect(field).toHaveValue('hello world')
})

test('Delete edits a focused field range and retains its native Undo history', async () => {
  const field = await focusTextField('abcdef')
  await field.evaluate((input: HTMLInputElement) => input.setSelectionRange(1, 4))
  expect(await runAsNativeMenu('selection.delete')).toEqual([])
  await expect(field).toHaveValue('aef')
  expect(await runAsNativeMenu('edit.undo')).toEqual([])
  await expect(field).toHaveValue('abcdef')
})

test('Delete edits selected canvas text instead of dispatching layer deletion', async () => {
  await editor.canvas.selectTool('text')
  await editor.canvas.click(300, 300)
  await editor.page.keyboard.type('Edit text sample')
  const before = await getSelectedNode(editor.page)
  expect(before?.type).toBe('TEXT')
  await editor.page.keyboard.press('ControlOrMeta+a')
  await editor.page.keyboard.press('ArrowLeft')
  for (let index = 0; index < 5; index++) await editor.page.keyboard.press('ArrowRight')
  for (let index = 0; index < 4; index++) await editor.page.keyboard.press('Shift+ArrowRight')

  const input = editor.page.locator('textarea[data-canvas-text-input]')
  await input.dispatchEvent('compositionstart')
  expect(await runAsNativeMenu('selection.delete')).toEqual([])
  expect((await getSelectedNode(editor.page))?.text).toBe('Edit text sample')
  await input.dispatchEvent('compositionend', { data: '' })
  expect(await runAsNativeMenu('selection.delete')).toEqual([])
  await expect.poll(async () => (await getSelectedNode(editor.page))?.text).toBe('Edit  sample')
  expect((await getSelectedNode(editor.page))?.id).toBe(before?.id)
  await (await openAppMenu(editor.page, 'Edit')).getByRole('menuitem', { name: /^Undo\b/ }).click()
  await expect.poll(async () => (await getSelectedNode(editor.page))?.text).toBe('Edit text sample')
})

test('canvas commands wait while a text field has focus, view commands do not', async () => {
  await focusTextField('Name')

  expect(await runAsNativeMenu('selection.duplicate')).toEqual([])
  expect(await runAsNativeMenu('selection.group')).toEqual([])
  expect(await runAsNativeMenu('view.zoomFit')).toEqual(['view.zoomFit'])
})

test('menu commands act on the document when the canvas has focus', async () => {
  await editor.page.locator('canvas').first().focus()

  expect(await runAsNativeMenu('selection.selectAll')).toEqual(['selection.selectAll'])
  expect(await runAsNativeMenu('edit.undo')).toEqual(['edit.undo'])
})

test('a page field keeps its edits while a canvas text edit stays open', async () => {
  await editor.canvas.selectTool('text')
  await editor.canvas.click(300, 300)
  await editor.page.keyboard.type('Hi')
  // In the canvas text editor, Select All selects its text and leaves the document alone.
  expect(await runAsNativeMenu('selection.selectAll')).toEqual([])

  // Focus leaves for a page field; the text edit stays open behind it.
  const field = await focusTextField('')
  await field.pressSequentially('abc')

  expect(await runAsNativeMenu('selection.duplicate')).toEqual([])
  expect(await runAsNativeMenu('edit.undo')).toEqual([])
  await expect(field).toHaveValue('')
})

test('native button activation retains Enter and Space while canvas Space still pans', async ({
  page
}) => {
  await page.goto('/?test')
  const canvas = new CanvasHelper(page)
  await canvas.waitForInit()
  const move = page.getByTestId('toolbar').getByRole('button', { name: 'Move', exact: true })
  const activeTool = () => page.evaluate(() => window.openPencil?.getStore?.().state.activeTool)

  for (const key of ['Enter', 'NumpadEnter', 'Space']) {
    await page.mouse.click(500, 400)
    await page.keyboard.press('r')
    expect(await activeTool()).toBe('RECTANGLE')
    await move.focus()
    if (key === 'Space') {
      await page.keyboard.down(key)
      expect(await activeTool()).toBe('RECTANGLE')
      await page.keyboard.up(key)
    } else {
      await page.keyboard.press(key)
    }
    expect(await activeTool()).toBe('SELECT')
  }

  await page.mouse.click(500, 400)
  await page.keyboard.down('Space')
  expect(await activeTool()).toBe('HAND')
  await page.keyboard.up('Space')
  expect(await activeTool()).toBe('SELECT')
  canvas.assertNoErrors()
})

test('pan momentum follows the release and the setting persists across a reload', async ({
  page
}) => {
  await page.goto('/?test')
  const canvas = new CanvasHelper(page)
  await canvas.waitForInit()
  const panX = () => page.evaluate(() => window.openPencil?.getStore?.().state.panX ?? 0)

  async function dragPan() {
    const before = await panX()
    await page.mouse.click(500, 400)
    await page.keyboard.down('Space')
    await page.mouse.move(500, 400)
    await page.mouse.down()
    await page.mouse.move(620, 400, { steps: 4 })
    const atRelease = await panX()
    await page.mouse.up()
    await page.keyboard.up('Space')
    expect(atRelease).toBeGreaterThan(before + 60)
    return atRelease
  }

  const releaseWithMomentum = await dragPan()
  await expect.poll(panX).toBeGreaterThan(releaseWithMomentum + 3)

  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+,' : 'Control+,')
  await page.getByTestId('settings-section-editor').click()
  const setting = page.getByRole('switch', { name: 'Pan momentum', exact: true })
  await expect(setting).toBeChecked()
  await setting.click()
  await expect(setting).not.toBeChecked()

  await page.reload()
  await canvas.waitForInit()
  const releaseWithoutMomentum = await dragPan()
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, 300)
      })
  )
  expect(await panX()).toBe(releaseWithoutMomentum)
  canvas.assertNoErrors()
})
