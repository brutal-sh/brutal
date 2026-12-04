import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'

const editor = useEditorSetupWithClear('/?test')

test('returns from a main component to the exact instance and viewport', async () => {
  const { page } = editor
  const fixture = await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor unavailable')
    const pageId = store.state.currentPageId
    const library = store.graph.addPage('Shared components')
    const component = store.graph.createNode('COMPONENT', library.id, {
      name: 'Button',
      x: 120,
      y: 120,
      width: 80,
      height: 36
    })
    store.createInstanceFromComponent(component.id, 100, 160)
    const origin = store.createInstanceFromComponent(component.id, 300, 160)
    if (!origin) throw new Error('Instance unavailable')
    store.centerOn(320, 180, 1.5)
    return {
      mainId: component.id,
      mainPageId: library.id,
      origin,
      original: {
        selected: [origin],
        pageId,
        panX: store.state.panX,
        panY: store.state.panY,
        zoom: store.state.zoom
      }
    }
  })
  const readView = () =>
    page.evaluate(() => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      return {
        selected: [...store.state.selectedIds],
        pageId: store.state.currentPageId,
        panX: store.state.panX,
        panY: store.state.panY,
        zoom: store.state.zoom
      }
    })
  const goToMain = page.getByRole('button', { name: 'Go to main component' })
  const returnToInstance = page.getByRole('button', { name: 'Return to instance', exact: true })
  const dismiss = page.getByRole('button', { name: 'Dismiss return to instance', exact: true })

  await goToMain.click()
  await expect.poll(readView).toMatchObject({
    pageId: fixture.mainPageId,
    selected: [fixture.mainId]
  })
  await returnToInstance.click()
  await expect.poll(readView).toEqual(fixture.original)
  await expect(returnToInstance).toBeHidden()

  await goToMain.click()
  await dismiss.click()
  await expect(returnToInstance).toBeHidden()
  await expect.poll(readView).toMatchObject({
    pageId: fixture.mainPageId,
    selected: [fixture.mainId]
  })

  await page.evaluate(async ({ original, origin }) => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor unavailable')
    await store.switchPage(original.pageId)
    store.select([origin])
  }, fixture)
  await goToMain.click()
  await expect(returnToInstance).toBeVisible()
  await page.evaluate((id) => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor unavailable')
    store.graph.deleteNode(id)
  }, fixture.origin)
  await returnToInstance.click()
  await expect(returnToInstance).toBeHidden()
  await expect.poll(readView).toMatchObject({
    pageId: fixture.mainPageId,
    selected: [fixture.mainId]
  })
})
