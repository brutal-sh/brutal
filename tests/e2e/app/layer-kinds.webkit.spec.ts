import { expect, test } from '@playwright/test'

import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'

import { CanvasHelper } from '#tests/helpers/canvas'
import { showLayers } from '#tests/helpers/document/existing-file-recovery'
import { openAppMenu } from '#tests/helpers/menu'

test('keeps script and unavailable reference layers identifiable in Layers', async ({ page }) => {
  const io = new IORegistry(BUILTIN_IO_FORMATS)
  const { graph } = await io.readDocument({
    name: 'layer-kinds.pen',
    data: new TextEncoder().encode(
      JSON.stringify({
        version: '2.22',
        imports: { ui: 'missing.lib.pen' },
        children: [
          { id: 'plain', type: 'frame', name: 'Plain frame', width: 100, height: 80 },
          {
            id: 'group',
            type: 'group',
            name: 'Design group',
            children: [{ id: 'square', type: 'rectangle', width: 40, height: 40 }]
          },
          {
            id: 'vector',
            type: 'path',
            name: 'Open path',
            geometry: 'M 0 0 L 50 40',
            width: 50,
            height: 40
          },
          { id: 'script', type: 'script', name: 'Script layer', width: 100, height: 80 },
          {
            id: 'reference',
            type: 'ref',
            ref: 'ui:button',
            name: 'Button reference',
            width: 100,
            height: 80
          }
        ]
      })
    ),
    readAsset: async () => null,
    preserveMissingPenLibraries: true
  })
  const file = await io.writeDocument('brut', graph, { renderThumbnail: false })
  await page.addInitScript(() => {
    window.showOpenFilePicker = undefined
  })
  await page.goto('/')
  const canvas = new CanvasHelper(page)
  await canvas.waitForInit()
  const chooser = page.waitForEvent('filechooser')
  await (await openAppMenu(page, 'File')).getByRole('menuitem', { name: /^Open…/ }).click()
  await (
    await chooser
  ).setFiles({
    name: 'layer-kinds.brut',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(
      typeof file.data === 'string' ? new TextEncoder().encode(file.data) : file.data
    )
  })
  await showLayers(page)

  const row = (name: string) => page.getByTestId('layers-item').filter({ hasText: name })
  const names = ['Plain frame', 'Design group', 'Open path', 'Script layer', 'Button reference']
  await expect(page.getByTestId('layers-item')).toHaveCount(names.length)
  const glyphs = []
  for (const name of names) {
    const icon = row(name).locator('[data-slot="icon"]')
    await expect(icon).toBeVisible()
    glyphs.push(await icon.innerHTML())
  }
  expect(new Set(glyphs).size).toBe(names.length)
  await expect(
    page.getByRole('treeitem', { name: /Button reference.*Linked library “ui” is unavailable/ })
  ).toBeVisible()
  await expect(row('Plain frame')).not.toContainText('is unavailable.')
  await row('Button reference').click()
  await expect(row('Button reference')).toHaveAttribute('data-selected', 'true')

  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    const node = store?.getSelectedNodes().find((layer) => layer.name === 'Button reference')
    if (!store || !node) throw new Error('Missing fixture reference')
    store.graph.updateNode(node.id, { pluginData: [] })
  })
  await expect(row('Button reference')).not.toContainText('is unavailable.')
  await expect(row('Button reference')).toHaveAttribute('data-selected', 'true')
})
