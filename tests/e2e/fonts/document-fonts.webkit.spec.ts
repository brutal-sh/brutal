import { readFile } from 'node:fs/promises'

import type * as IOModule from '@open-pencil/core/io'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { expect, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'
import { repoPath } from '#tests/helpers/paths'

test('same-name document fonts stay distinct on the live canvas after graph switches', async ({
  page
}) => {
  const files = await Promise.all(
    ['Anton-Regular.ttf', 'Inter-SemiBold.ttf'].map(async (file) =>
      Array.from(await readFile(repoPath('packages/core/assets/' + file)))
    )
  )
  await page.goto('/?test&no-rulers')
  const canvas = new CanvasHelper(page)
  await canvas.waitForInit()

  // Browser files have no sibling-directory permission. Supply the two owned files through
  // Core's normal host reader and view the resulting documents in the real canvas component.
  const documents = await page.evaluateHandle(async (fonts) => {
    const url = new URL('/packages/core/src/io/index.ts', location.href).href
    const { IORegistry, BUILTIN_IO_FORMATS } = (await import(
      /* @vite-ignore */ url
    )) as typeof IOModule
    const io = new IORegistry(BUILTIN_IO_FORMATS)
    const design = new TextEncoder().encode(
      JSON.stringify({
        version: '2.22',
        fonts: [{ name: 'Document Scoped Fixture', url: './local.ttf' }],
        children: [
          {
            id: 'font-probe',
            type: 'text',
            textGrowth: 'auto',
            x: 90,
            y: 90,
            fontSize: 48,
            fontFamily: 'Document Scoped Fixture',
            fill: '#000000',
            content: 'WWW Minimum mm'
          }
        ]
      })
    )
    return Promise.all(
      fonts.map(
        async (bytes, index) =>
          (
            await io.readDocument({
              name: `document-${index}.pen`,
              data: design,
              readAsset: async (file) => (file === './local.ttf' ? Uint8Array.from(bytes) : null)
            })
          ).graph
      )
    )
  }, files)

  async function switchTo(index: number) {
    const metrics = await documents.evaluate((graphs: SceneGraph[], selected) => {
      const store = window.openPencil?.getStore?.()
      const graph = graphs[selected]
      if (!store || !graph) throw new Error('Editor or test document unavailable')
      store.replaceGraph(graph)
      const node = store.graph.getNode('font-probe')
      return { family: node?.fontFamily, width: node?.width ?? 0 }
    }, index)
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        })
    )
    expect(metrics.family).toBe('Document Scoped Fixture')
    expect(metrics.width).toBeGreaterThan(0)
    return metrics.width
  }

  const firstWidth = await switchTo(0)
  const scene = page.getByTestId('scene-canvas-element')
  const first = await scene.screenshot()
  const secondWidth = await switchTo(1)
  const second = await scene.screenshot()
  expect(Math.abs(firstWidth - secondWidth)).toBeGreaterThan(15)
  expect(first.equals(second)).toBe(false)
  expect(first).toMatchSnapshot('first-document.png')
  expect(second).toMatchSnapshot('second-document.png')
  expect(await switchTo(0)).toBe(firstWidth)
  await expect.poll(async () => (await scene.screenshot()).equals(first)).toBe(true)
  await documents.dispose()
  canvas.assertNoErrors()
})
