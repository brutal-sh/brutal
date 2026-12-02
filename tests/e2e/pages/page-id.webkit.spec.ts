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
