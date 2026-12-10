import {
  createCanvasKitRasterCodec,
  headlessRenderNodes,
  initCanvasKit
} from '@open-pencil/core/io/formats/raster'

import { extractedPageToGraph } from '@/app/browser-preview/dom/convert'

import { expect, test } from '#tests/e2e/fixtures'
import { readFixture } from '#tests/helpers/browser/extract-page'

test('preserves the propagated body color below a short page in editable import', async ({
  page
}) => {
  const result = await readFixture(
    page,
    '<style>body{margin:0;background:#234b6b}</style><main>Compact import QA</main>'
  )
  expect(result.background).toBe('rgb(35, 75, 107)')
  const body = result.nodes.find(({ tag }) => tag === 'body')
  expect(body?.style['background-color']).toBe('rgba(0, 0, 0, 0)')
  expect(body?.box.height).toBeLessThan(result.height)
  const { graph, root } = extractedPageToGraph(result)
  const codec = createCanvasKitRasterCodec(await initCanvasKit())
  const bytes = await headlessRenderNodes(graph, graph.getPages()[0].id, [root.id], { scale: 1 })
  const imported = bytes && codec.decode(bytes)
  if (!imported) throw new Error('Could not read the imported page pixels')
  const index = ((imported.height - 4) * imported.width + 4) * 4
  expect(Array.from(imported.data.subarray(index, index + 4))).toEqual([35, 75, 107, 255])
})

test('keeps independent root and body paint when body color does not propagate', async ({
  page
}) => {
  const translucentBody = 'body{margin:0;background:rgba(35,75,107,.5)}'
  for (const [css, background] of [
    ['html{background:#242136}', 'rgb(36, 33, 54)'],
    ['body{contain:paint}', 'rgb(255, 255, 255)']
  ]) {
    const result = await readFixture(
      page,
      `<style>${translucentBody}${css}</style><main>Page</main>`
    )
    expect(result.background).toBe(background)
    expect(result.nodes.find(({ tag }) => tag === 'body')?.style['background-color']).toBe(
      'rgba(35, 75, 107, 0.5)'
    )
  }
  const result = await readFixture(page, `<style>${translucentBody}</style><main>Page</main>`)
  expect(result.background).toBe('rgba(35, 75, 107, 0.5)')
  expect(result.nodes.find(({ tag }) => tag === 'body')?.style['background-color']).toBe(
    'rgba(0, 0, 0, 0)'
  )
})

const disclosureContent = `
    <style>
      .clipped { position:absolute; width:1px; height:1px; clip-path:inset(50%) }
      .collapsed-axis { clip-path:inset(75% 0px 40% 0px) }
      .nav::after { content:'Hidden generated text'; display:none }
      .spacer::before { content:''; position:static; display:inline-block; width:24px;
        height:12px; border:2px solid transparent; clip-path:none; transform:rotate(15deg) }
      h1::before { content:'Fully clipped generated text'; position:absolute; clip-path:inset(50%) }
      .forced::details-content { content-visibility:visible }
      .skipped { content-visibility:hidden; width:160px; height:60px; background:#14283c }
      .skipped::before { content:'Hidden before text' }
    </style>
    <a class="clipped">Skip this painted result</a>
    <div class="collapsed-axis"><iframe src="about:blank"></iframe></div>
    <h1 class="spacer">Editable heading</h1>
    <details>
      <summary class="nav">Closed menu</summary>
      <div style="position:absolute;z-index:8">
        <img src="data:image/png;base64,broken" width="80" height="40">
        <p>Hidden menu items</p>
      </div>
    </details>
    <details open><summary>Open menu</summary><p>Open menu items</p></details>
    <details class="forced"><summary>Painted menu</summary><p>Painted menu items</p></details>
    <aside class="skipped"><iframe src="about:blank"></iframe><p>Hidden descendants</p></aside>
    <img class="skipped" src="data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20width=%2716%27%20height=%2716%27%3E%3Crect%20width=%2716%27%20height=%2716%27/%3E%3C/svg%3E" alt="Hidden image pixels">
  `

test('imports what browsers paint when disclosure content and accessibility text are hidden', async ({
  page
}) => {
  const result = await readFixture(page, disclosureContent)
  const visibleText = [
    'Editable heading',
    'Closed menu',
    'Open menu',
    'Open menu items',
    'Painted menu',
    'Painted menu items'
  ]
  expect(result.nodes.flatMap(({ text }) => (text?.trim() ? [text.trim()] : []))).toEqual(
    visibleText
  )
  expect(result.nodes.some((node) => node.tag === 'iframe')).toBe(false)
  expect(result.nodes.some((node) => node.tag === '::before')).toBe(false)
  const heading = result.nodes.find((node) => node.tag === 'h1')
  const headingText = result.nodes.find((node) => node.text === 'Editable heading')
  expect(heading && headingText && headingText.box.x - heading.box.x).toBe(28)
  const skippedBox = {
    box: { width: 160, height: 60 },
    style: { 'background-color': 'rgb(20, 40, 60)' }
  }
  expect(result.nodes.find((node) => node.tag === 'aside')).toMatchObject(skippedBox)
  const hiddenImage = result.nodes.find((node) => node.tag === 'img')
  expect(hiddenImage).toMatchObject(skippedBox)
  expect(hiddenImage?.image).toBeUndefined()

  const { graph } = extractedPageToGraph(result)
  const textLayers = [...graph.getAllNodes()].filter((node) => node.type === 'TEXT')
  expect(textLayers.map((node) => node.text?.trim())).toEqual(visibleText)
})

test('imports editable text and paint from the composed open shadow tree', async ({ page }) => {
  const snapshot = await readFixture(
    page,
    `
      <style>body{margin:0}qa-card{display:block;width:360px;background:#193453;color:white}</style>
      <qa-card>Assigned plain text<span slot="subheading">Assigned heading</span>
        <span slot="absent">Unassigned content</span>
      </qa-card>
      <script>
        const card = document.querySelector('qa-card').attachShadow({mode:'open'});
        card.innerHTML = '<header style="margin:0;padding:16px"><h1 style="margin:0">Shadow headline</h1>' +
          '<slot name="subheading">Unused fallback</slot><div><slot></slot></div>' +
          '<div><slot name="missing">Rendered fallback</slot></div></header>' +
          '<div style="display:none">Hidden shadow content</div>';
      </script>
    `
  )
  const host = snapshot.nodes.find(({ tag }) => tag === 'qa-card')
  expect(host).toMatchObject({
    box: { x: 0, width: 360 },
    style: { 'background-color': 'rgb(25, 52, 83)' }
  })
  expect(snapshot.nodes.find(({ tag }) => tag === 'header')?.parentId).toBe(host?.id)
  const { graph } = extractedPageToGraph(snapshot)
  expect(
    [...graph.getAllNodes()].filter(({ type }) => type === 'TEXT').map(({ text }) => text.trim())
  ).toEqual(['Shadow headline', 'Assigned heading', 'Assigned plain text', 'Rendered fallback'])
})

test('imports same-origin frame text, paint and geometry as editable layers', async ({ page }) => {
  await page.route('**/editable-frame-child', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><style>
        body{margin:0;background:#234b6b}
        h1{margin:0;padding:16px;color:white;font:700 24px sans-serif}
        </style><h1>Editable frame heading</h1>`
    })
  )
  const snapshot = await readFixture(
    page,
    `<style>body{margin:0}iframe{display:block;width:272px;height:144px;margin:32px 0 0 40px;
      border:4px solid #ba5123}</style>
      <iframe src="/editable-frame-child" title="Local preview"></iframe>`
  )
  const viewport = snapshot.nodes.find(({ tag }) => tag === 'iframe viewport')
  expect(viewport).toMatchObject({
    box: { x: 44, y: 36, width: 272, height: 144 },
    style: { 'background-color': 'rgb(35, 75, 107)', overflow: 'hidden' }
  })
  const { graph, root } = extractedPageToGraph(snapshot)
  const nodes = [...graph.getAllNodes()]
  expect(nodes.find(({ name }) => name === 'iframe viewport')?.clipsContent).toBe(true)
  expect(nodes.filter(({ type }) => type === 'TEXT').map(({ text }) => text)).toEqual([
    'Editable frame heading'
  ])
  const codec = createCanvasKitRasterCodec(await initCanvasKit())
  const bytes = await headlessRenderNodes(graph, graph.getPages()[0].id, [root.id], { scale: 1 })
  const imported = bytes && codec.decode(bytes)
  if (!imported) throw new Error('Could not read the imported page pixels')
  const border = (48 * imported.width + 41) * 4
  const background = (150 * imported.width + 50) * 4
  expect(Array.from(imported.data.subarray(border, border + 4))).toEqual([186, 81, 35, 255])
  expect(Array.from(imported.data.subarray(background, background + 4))).toEqual([35, 75, 107, 255])
})

test('diagnoses a visible cross-origin iframe without reading its document', async ({ page }) => {
  await page.route('http://frame-only.test/opaque', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Foreign content</h1>' })
  )
  await expect(
    readFixture(
      page,
      '<main>Local content</main><iframe src="http://frame-only.test/opaque"></iframe>'
    )
  ).rejects.toThrow(/Unsupported visible content: iframe.*same-origin.*Screenshot/)
})

test('retains the macOS WebKit default face and explicit font family names', async ({ page }) => {
  const result = await readFixture(
    page,
    `<h1 lang="en">Default heading</h1>
    <p>Default paragraph</p>
    <p lang="ja">Japanese default</p>
    <p lang="zh-Hant">Traditional Han default</p>
    <p lang="zh-Hans">Simplified Han default</p>
    <p lang="ko">Korean default</p>
    <p style="font-family: 'Missing Named Test Face'">Explicit face</p>`,
    true
  )
  const { graph } = extractedPageToGraph(result)
  const text = [...graph.getAllNodes()].filter((node) => node.type === 'TEXT')
  expect(text.map((node) => [node.text, node.fontFamily, node.fontWeight])).toEqual([
    ['Default heading', 'Times', 700],
    ['Default paragraph', 'Times', 400],
    ['Japanese default', 'Hiragino Mincho ProN', 400],
    ['Traditional Han default', 'Songti TC', 400],
    ['Simplified Han default', 'Songti SC', 400],
    ['Korean default', 'AppleMyungjo', 400],
    ['Explicit face', 'Missing Named Test Face', 400]
  ])
})

test('keeps diagnostics for visible clips and currently opened disclosure contents', async ({
  page
}) => {
  await expect(
    readFixture(
      page,
      `
    <div style="clip-path:inset(0px 49% 0px 49%)">Partially clipped image comparison</div>
    <details open><summary>Open menu</summary><iframe src="about:blank"></iframe></details>
    <qa-opaque style="display:block;width:60px;height:30px"></qa-opaque>
    <script>document.querySelector('qa-opaque').attachShadow({mode:'closed'}).textContent='Opaque';</script>
    <img src="data:image/png;base64,broken" width="80" height="40">
  `
    )
  ).rejects.toThrow(
    /Unsupported clip-path.*\n.*Unsupported visible content: iframe.*\n.*Unsupported visible content: qa-opaque.*\n.*The image is not loaded/
  )
})

test('projects a measured browser line without rewrapping it in the editor', async ({ page }) => {
  const result = await readFixture(
    page,
    `<h1 style="width:450px">Keep the source.</h1>
    <p style="width:65px">Already wrapped in the browser</p>
    <p style="width:450px;text-align:center">Keep centered alignment</p>`
  )
  const { graph } = extractedPageToGraph(result)
  const textLayers = [...graph.getAllNodes()].filter((node) => node.type === 'TEXT')
  expect(textLayers.map(({ text, textAutoResize }) => [text, textAutoResize])).toEqual([
    ['Keep the source.', 'WIDTH_AND_HEIGHT'],
    ['Already wrapped in the browser', 'NONE'],
    ['Keep centered alignment', 'NONE']
  ])
})
