import { readFile } from 'node:fs/promises'

import { unzipSync } from 'fflate'

import { expect, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'
import { openAppMenu } from '#tests/helpers/menu'

test('snapshot names missing files before allowing an incomplete export', async ({ page }) => {
  await page.goto('/?test&no-rulers')
  const canvas = new CanvasHelper(page)
  await canvas.waitForInit()
  await page.evaluate(() => {
    window.showOpenFilePicker = undefined
    window.showSaveFilePicker = undefined
  })
  const chooser = page.waitForEvent('filechooser')
  await (await openAppMenu(page, 'File')).getByRole('menuitem', { name: /^Open…/ }).click()
  await (
    await chooser
  ).setFiles({
    name: 'Missing assets.pen',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        version: '2.22',
        fonts: [{ name: 'Fixture Relative Inter', url: './missing.ttf' }],
        children: [
          {
            id: 'image',
            type: 'rectangle',
            width: 100,
            height: 100,
            fill: { type: 'image', url: './tiles.png', mode: 'contain' }
          },
          {
            id: 'shader',
            type: 'rectangle',
            x: 120,
            width: 100,
            height: 100,
            fill: { type: 'shader', url: './checks.glsl' }
          },
          { id: 'script', type: 'script', x: 240, width: 100, height: 100, scriptUri: './tool.js' }
        ]
      })
    )
  })
  await expect(page.getByRole('tab', { name: /Missing assets/ })).toBeVisible()
  await canvas.waitForInit()
  const dialog = page.getByRole('dialog', { name: 'Export snapshot', exact: true })
  const warning = dialog.getByRole('alert', { name: 'Missing dependencies' })
  async function openSnapshot() {
    await (
      await openAppMenu(page, 'File')
    )
      .getByRole('menuitem', { name: 'Export Snapshot…', exact: true })
      .click()
    await expect(warning).toBeVisible()
  }
  const downloads: string[] = []
  page.on('download', (download) => downloads.push(download.suggestedFilename()))
  await openSnapshot()
  for (const name of ['tiles.png', 'checks.glsl', 'tool.js', 'missing.ttf']) {
    await expect(warning.getByText(name, { exact: false })).toBeVisible()
  }
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(downloads).toEqual([])

  await openSnapshot()
  await dialog.getByRole('button', { name: 'Retry dependencies', exact: true }).click()
  await expect(warning).toBeVisible()
  expect(downloads).toEqual([])
  await dialog.screenshot({ path: test.info().outputPath('missing-dependencies.png') })
  const downloading = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Export incomplete snapshot', exact: true }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toBe('Missing assets-snapshot.zip')
  const path = await download.path()
  if (!path) throw new Error('Snapshot download unavailable')
  expect(Object.keys(unzipSync(await readFile(path)))).toEqual(['Missing assets.pen'])
  await expect(dialog).not.toBeVisible()
  await openSnapshot()
  await expect(warning.getByText('tiles.png', { exact: false })).toBeVisible()
})
