import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'

const editor = useEditorSetup()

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

test('a page grip cancels with Escape and reorders on release without switching pages', async () => {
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
