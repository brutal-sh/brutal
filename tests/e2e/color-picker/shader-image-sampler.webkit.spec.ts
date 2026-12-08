import { readFile } from 'node:fs/promises'

import type * as CoreIO from '@open-pencil/core/io'
import { createCanvasKitRasterCodec, initCanvasKit } from '@open-pencil/core/io/formats/raster'

import type * as ImportedTabs from '@/app/tabs/open/imported'

import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'
import { expectDefined } from '#tests/helpers/assert'
import { shaderDriver } from '#tests/helpers/canvas/shader-driver'
import { openAppMenu } from '#tests/helpers/menu'
import { testPath } from '#tests/helpers/paths'

const editor = useEditorSetupWithClear('/?test&no-rulers')
const shader = shaderDriver(() => editor.page)
const shaderPath = './shaders/sample.glsl'
const texturePath = './assets/two-color-alpha.png'

test('a document-relative shader image animates on canvas and keeps its time-zero orientation and alpha in PNG export', async () => {
  const { page, canvas } = editor
  const fixture = (name: string) => testPath('fixtures/shaders/image-sampler', name)
  const [design, ...assets] = await Promise.all(
    ['document.pen', shaderPath, texturePath].map(async (name) =>
      Array.from(await readFile(fixture(name)))
    )
  )

  // A web file has no sibling folder. Give the production document reader the same narrow
  // interface it uses to request the shader file and image next to a native document.
  const requested = await page.evaluate(
    async ({ design, assets }) => {
      const ioModule = '/@id/@open-pencil/core/io'
      const { IORegistry, penFormat }: typeof CoreIO = await import(ioModule)
      const tabsModule = '/src/app/tabs/open/imported.ts'
      const { showImportedGraph }: typeof ImportedTabs = await import(tabsModule)
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      const byPath = new Map<string, number[]>(assets)
      const requestedAssets: string[] = []
      const { graph } = await new IORegistry([penFormat]).readDocument({
        name: 'Image sampler.pen',
        data: Uint8Array.from(design),
        readAsset: async (path) => {
          requestedAssets.push(path)
          const bytes = byPath.get(path)
          return bytes ? Uint8Array.from(bytes) : null
        }
      })
      await showImportedGraph(store, graph)
      window.showSaveFilePicker = undefined
      return requestedAssets
    },
    {
      design,
      assets: [
        [shaderPath, assets[0]],
        [texturePath, assets[1]]
      ] as const
    }
  )
  expect(requested).toEqual(expect.arrayContaining([shaderPath, texturePath]))

  await page.getByRole('tab', { name: 'Layers', exact: true }).click()
  await page.getByText('Texture swatch', { exact: true }).click()
  await shader.settle()
  const still = await shader.read()
  expect(still?.fragment?.uniforms).toEqual({ textureImage: texturePath })
  expect(still?.pixels?.[0]).toEqual([255, 0, 0, 255])

  const codec = createCanvasKitRasterCodec(await initCanvasKit())
  const samplePosition = await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    const node = store?.graph.getNode('sample')
    if (!store || !node) throw new Error('Texture swatch unavailable')
    const { zoom, panX, panY } = store.state
    return { x: (node.x + 16) * zoom + panX, y: (node.y + 16) * zoom + panY }
  })
  const bounds = expectDefined(
    await page.getByTestId('scene-canvas-element').boundingBox(),
    'scene canvas bounds'
  )
  const sampleLiveRedTexel = async () => {
    const screenshot = await page.screenshot({
      clip: {
        x: Math.floor(bounds.x + samplePosition.x),
        y: Math.floor(bounds.y + samplePosition.y),
        width: 1,
        height: 1
      },
      scale: 'css'
    })
    return [...expectDefined(codec.decode(screenshot), 'live texture sample').data]
  }
  const intervals = [40, 60, 90, 130]
  await expect.poll(sampleLiveRedTexel, { intervals }).toEqual([0, 255, 0, 255])
  await expect.poll(sampleLiveRedTexel, { intervals }).toEqual([255, 255, 0, 255])

  const file = await openAppMenu(page, 'File')
  await file.getByRole('menuitem', { name: 'Export selection…', exact: true }).hover()
  const exporting = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'PNG', exact: true }).click()
  const path = test.info().outputPath('shader-image-sample.png')
  await (await exporting).saveAs(path)
  const png = await readFile(path)
  const image = expectDefined(codec.decode(png), 'exported texture swatch')
  expect([image.width, image.height]).toEqual([64, 64])
  const pixel = (x: number, y: number) => {
    const offset = (y * image.width + x) * 4
    return Array.from(image.data.slice(offset, offset + 4))
  }
  expect([pixel(16, 16), pixel(48, 16), pixel(16, 48), pixel(48, 48)]).toEqual([
    [255, 0, 0, 255],
    [0, 0, 255, 128],
    [0, 0, 0, 0],
    [0, 0, 255, 255]
  ])
  expect(png).toMatchSnapshot('shader-image-sample.png', {
    maxDiffPixelRatio: 0,
    threshold: 0
  })
  canvas.assertNoErrors()
})
