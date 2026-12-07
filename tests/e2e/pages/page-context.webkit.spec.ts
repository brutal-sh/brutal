import { expect, test, useIsolatedEditorSetupWithClear } from '#tests/e2e/fixtures'

const editor = useIsolatedEditorSetupWithClear()

test('copies the page ID from the context menu of an inactive page', async () => {
  const { page } = editor
  await page.getByRole('tab', { name: 'Layers', exact: true }).click()
  await page.getByTestId('pages-add').click()
  const rows = page.getByTestId('pages-row')
  const firstPage = rows.first()
  const secondPage = rows.nth(1)
  await expect(secondPage).toHaveAttribute('data-active', 'true')
  const firstId = await firstPage.getAttribute('data-page-id')
  expect(firstId).toBeTruthy()
  const clipboard = await page.evaluateHandle(() => {
    const target = navigator.clipboard
    const originalWrite = target.write
    const originalExec = document.execCommand
    let text = ''
    target.write = async ([item]) => {
      if (!item) throw new Error('Expected a plain-text clipboard item')
      text = await (await item.getType('text/plain')).text()
    }
    document.execCommand = (command, ...args) => {
      if (command !== 'copy') return originalExec.call(document, command, ...args)
      const active = document.activeElement
      if (!(active instanceof HTMLTextAreaElement)) throw new Error('Expected selected text')
      text = active.value.slice(active.selectionStart, active.selectionEnd)
      return true
    }
    return {
      read: () => text,
      restore: () => {
        target.write = originalWrite
        document.execCommand = originalExec
      }
    }
  })

  try {
    await firstPage.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Copy page ID', exact: true }).click()
    await expect.poll(() => clipboard.evaluate((probe) => probe.read())).toBe(firstId)
    await expect(secondPage).toHaveAttribute('data-active', 'true')
  } finally {
    await clipboard.evaluate((probe) => probe.restore())
    await clipboard.dispose()
  }
})

test('moves an inactive page through its keyboard menu and can undo the move', async () => {
  const { page } = editor
  await page.getByRole('tab', { name: 'Layers', exact: true }).click()
  const rows = page.getByTestId('pages-row')
  const addPage = page.getByTestId('pages-add')
  const initialCount = await rows.count()
  for (let count = initialCount; count < 3; count++) {
    await addPage.click()
    await expect(rows).toHaveCount(count + 1)
  }

  await expect(rows).toHaveCount(3)
  const [first, second, current] = await rows.evaluateAll((items) =>
    items.map((item) => item.getAttribute('data-page-id'))
  )
  const order = () =>
    rows.evaluateAll((items) => items.map((item) => item.getAttribute('data-page-id')))

  const firstItem = rows.first().getByTestId('pages-item')
  await firstItem.press('Shift+F10')
  const moveUp = page.getByRole('menuitem', { name: 'Move page up', exact: true })
  const moveDown = page.getByRole('menuitem', { name: 'Move page down', exact: true })
  await expect(moveUp).toBeDisabled()
  await expect(moveDown).toBeEnabled()
  await page.keyboard.press('m')
  await expect(moveDown).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(order).toEqual([second, first, current])
  await expect(rows.last()).toHaveAttribute('data-active', 'true')

  await editor.canvas.undo()
  await expect.poll(order).toEqual([first, second, current])
  await expect(rows.last()).toHaveAttribute('data-active', 'true')
})

test('a page grip or label cancels with Escape and reorders without switching pages', async () => {
  const { page } = editor
  await page.getByRole('tab', { name: 'Layers', exact: true }).click()
  const rows = page.getByTestId('pages-row')
  const addPage = page.getByTestId('pages-add')
  for (let count = await rows.count(); count < 3; count++) {
    await addPage.click()
    await expect(rows).toHaveCount(count + 1)
  }

  await rows.nth(1).getByTestId('pages-item').click()
  await expect(rows.nth(1)).toHaveAttribute('data-active', 'true')
  const order = () =>
    rows.evaluateAll((items) => items.map((item) => item.getAttribute('data-page-id')))
  const [first, current, last] = await order()

  const grip = rows.first().locator('[data-page-reorder-grip]')
  const from = await grip.boundingBox()
  const to = await rows.last().boundingBox()
  if (!from || !to) throw new Error('Expected the page reorder grip and destination row')

  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + 12, to.y + 18, { steps: 4 })
  await expect(rows.last()).toHaveAttribute('data-drop-position', 'after')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect.poll(order).toEqual([first, current, last])
  await expect(page.getByTestId('pages-drop-indicator')).toHaveCount(0)

  await grip.dragTo(rows.last(), { targetPosition: { x: 12, y: 18 } })

  await expect.poll(order).toEqual([current, last, first])
  await expect(rows.first()).toHaveAttribute('data-active', 'true')
  await editor.canvas.undo()
  await expect.poll(order).toEqual([first, current, last])

  const item = rows.first().getByTestId('pages-item')
  const label = await item.boundingBox()
  if (!label) throw new Error('Expected the page label')
  await page.mouse.move(label.x + 36, label.y + label.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + 36, to.y + 18, { steps: 4 })
  await expect(rows.last()).toHaveAttribute('data-drop-position', 'after')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect.poll(order).toEqual([first, current, last])
  await expect(rows.nth(1)).toHaveAttribute('data-active', 'true')

  await item.dragTo(rows.last(), {
    sourcePosition: { x: 36, y: 12 },
    targetPosition: { x: 36, y: 18 }
  })
  await expect.poll(order).toEqual([current, last, first])
  await expect(rows.first()).toHaveAttribute('data-active', 'true')
  const moved = rows.last().getByTestId('pages-item')
  await moved.click()
  await expect(rows.last()).toHaveAttribute('data-active', 'true')
  await moved.dblclick({ position: { x: 36, y: 12 } })
  await expect(rows.last().getByTestId('pages-item-input')).toBeFocused()
  await page.keyboard.press('Escape')
  editor.canvas.assertNoErrors()
})

test('duplicates and deletes selected pages as single undo steps', async () => {
  const { page } = editor
  await page.getByRole('tab', { name: 'Layers', exact: true }).click()
  const rows = page.getByTestId('pages-row')
  const addPage = page.getByTestId('pages-add')
  const order = () =>
    rows.evaluateAll((items) => items.map((item) => item.getAttribute('data-page-id')))
  const item = (index: number) => rows.nth(index).getByTestId('pages-item')
  for (let count = await rows.count(); count < 3; count++) {
    await addPage.click()
    await expect(rows).toHaveCount(count + 1)
  }

  const original = await order()
  expect(original).toHaveLength(3)
  await item(2).click()
  await expect(item(2)).toHaveAttribute('aria-current', 'page')

  await item(0).press('Control+Space')
  await item(1).press('Shift+Space')
  await expect(item(0)).toHaveAttribute('aria-pressed', 'true')
  await expect(item(1)).toHaveAttribute('aria-pressed', 'true')
  await expect(item(2)).toHaveAttribute('aria-pressed', 'false')
  await item(1).press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Duplicate 2 pages', exact: true }).click()

  await expect(rows).toHaveCount(5)
  const duplicated = await order()
  expect([duplicated[0], duplicated[2], duplicated[4]]).toEqual(original)
  expect(new Set(duplicated).size).toBe(5)
  await expect(item(4)).toHaveAttribute('aria-current', 'page')
  await editor.canvas.undo()
  await expect.poll(order).toEqual(original)
  await editor.canvas.redo()
  await expect.poll(order).toEqual(duplicated)
  await editor.canvas.undo()
  await expect.poll(order).toEqual(original)

  await item(0).press('Control+Space')
  await item(0).press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Delete 2 pages', exact: true }).click()
  await expect.poll(order).toEqual([original[1]])
  await expect(item(0)).toHaveAttribute('aria-current', 'page')
  await editor.canvas.undo()
  await expect.poll(order).toEqual(original)
  await expect(item(2)).toHaveAttribute('aria-current', 'page')

  await item(0).press('Control+Space')
  await item(2).press('Shift+Space')
  await item(2).press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: 'Delete 3 pages', exact: true })).toBeDisabled()
})

test('switches and adds a page from the canvas with the sidebar closed', async () => {
  const { page } = editor
  const sidebar = page.getByRole('button', { name: 'Toggle sidebar' })
  await sidebar.click()
  await expect(sidebar).toHaveAttribute('aria-expanded', 'false')

  const pages = page.getByRole('button', { name: /^Pages · / })
  await pages.focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: 'Page 1', exact: true })).toHaveAttribute(
    'aria-current',
    'page'
  )
  await page.getByRole('menuitem', { name: 'Add page', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Pages · Page 2' })).toBeVisible()

  await pages.press('ArrowDown')
  await page.getByRole('menuitem', { name: 'Page 1', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Pages · Page 1' })).toBeFocused()
  await expect(sidebar).toHaveAttribute('aria-expanded', 'false')
})

test('read-only pages cancel an open rename and keep edit actions disabled', async () => {
  const { page } = editor
  await page.getByRole('tab', { name: 'Layers', exact: true }).click()
  const addPage = page.getByTestId('pages-add')
  const rows = page.getByTestId('pages-row')
  const input = page.getByRole('textbox', { name: 'Page name', exact: true })
  await addPage.click()
  await expect(rows).toHaveCount(2)
  const originalName = await rows.first().getByTestId('pages-item').innerText()
  const setReadOnly = (value: boolean) =>
    page.evaluate((readOnly) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor store did not initialize')
      store.setReadOnly(readOnly)
    }, value)

  await rows.first().getByTestId('pages-item').dblclick()
  await expect(input).toBeFocused()
  await input.fill('Discard during read-only transition')
  await setReadOnly(true)
  await expect(input).toHaveCount(0)
  await expect(addPage).toBeDisabled()

  const firstItem = rows.first().getByTestId('pages-item')
  await firstItem.click()
  await expect(firstItem).toHaveAttribute('aria-current', 'page')
  await firstItem.dblclick()
  await expect(input).toHaveCount(0)
  await firstItem.press('Shift+F10')
  await expect(page.getByTestId('pages-context-rename')).toBeDisabled()
  await expect(page.getByRole('menuitem', { name: 'Copy page ID', exact: true })).toBeEnabled()
  await page.keyboard.press('Escape')

  await expect(rows).toHaveCount(2)
  await expect(firstItem).toHaveText(originalName)
  await setReadOnly(false)
  await expect(addPage).toBeEnabled()
  await firstItem.dblclick()
  await expect(input).toBeFocused()
  await input.fill('Editable page')
  await input.press('Enter')
  await expect(firstItem).toHaveText('Editable page')
  editor.canvas.assertNoErrors()
})
