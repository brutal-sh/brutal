import type { Page } from '@playwright/test'

import { getNodeWorldBounds } from '@open-pencil/scene-graph/coordinate'

import { extractedPageToGraph } from '@/app/browser-preview/dom/convert'
import type { browserImportTarget as placeBrowserImport } from '@/app/browser-preview/dom/placement'

import { expect, test } from '#tests/e2e/fixtures'
import { readFixture } from '#tests/helpers/browser/extract-page'
import { CanvasHelper } from '#tests/helpers/canvas'
import { mockOfficialCloudDiscovery } from '#tests/helpers/cloud/discovery'

test('imports positioned decorations as editable shapes at their painted bounds', async ({
  page
}) => {
  const extraction = await readFixture(
    page,
    `
    <style>
      article { position:relative; width:160px; height:100px; border:2px solid #111 }
      article::before, article::after { content:''; position:absolute; display:block }
      article::before { left:9px; top:7px; width:16px; height:16px;
        margin-left:3px; border:2px solid #153246; border-radius:50%; background:#d1f36b;
        transform:translate(4px, 2px) }
      article::after { right:12px; bottom:10px; width:14px; height:10px;
        padding:2px; background:#153246; border-radius:3px }
      p { position:absolute; top:44px; left:30px; margin:0 }
    </style>
    <article><p>Editable note</p></article>
  `
  )
  const { graph } = extractedPageToGraph(extraction)
  const shapes = [...graph.getAllNodes()]
  const circle = shapes.find((node) => node.name === '::before')
  const badge = shapes.find((node) => node.name === '::after')
  expect(circle).toMatchObject({
    type: 'FRAME',
    x: 18,
    y: 11,
    width: 20,
    height: 20,
    cornerRadius: 10,
    fills: [{ type: 'SOLID' }],
    strokes: [{ weight: 2 }]
  })
  expect(badge).toMatchObject({
    type: 'FRAME',
    x: 132,
    y: 78,
    width: 18,
    height: 14,
    cornerRadius: 3
  })
  expect(shapes.some((node) => node.type === 'TEXT' && node.text === 'Editable note')).toBe(true)
})

async function expectLogoUndoRedo(page: Page, extracted: Awaited<ReturnType<typeof readFixture>>) {
  await mockOfficialCloudDiscovery(page)
  await page.goto('/?test')
  const canvas = new CanvasHelper(page)
  await canvas.waitForInit()
  await canvas.clearCanvas()

  await page.evaluate(
    async ({ extracted, modulePath }) => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      store.graph.createNode('RECTANGLE', store.state.currentPageId, {
        name: 'Existing rectangle',
        width: 72,
        height: 36
      })
      const { browserImportTarget } = (await import(modulePath)) as {
        browserImportTarget: typeof placeBrowserImport
      }
      await browserImportTarget(store).place(extracted, () => true)
    },
    { extracted, modulePath: '/src/app/browser-preview/dom/placement.ts' }
  )

  const readCanvas = () =>
    page.evaluate(() => {
      const store = window.openPencil?.getStore?.()
      if (!store) throw new Error('Editor unavailable')
      const layers = store.graph.getChildren(store.state.currentPageId)
      return {
        topLevel: layers.map((node) => node.name),
        vectorCount: [...store.graph.getAllNodes()].filter((node) => node.type === 'VECTOR').length
      }
    })
  const imported = { topLevel: ['Existing rectangle', 'Visibility fixture'], vectorCount: 1 }
  await expect.poll(readCanvas).toEqual(imported)
  await page.getByTestId('canvas-element').focus()
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(readCanvas).toEqual({ topLevel: ['Existing rectangle'], vectorCount: 0 })
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect.poll(readCanvas).toEqual(imported)
  canvas.assertNoErrors()
}

test('imports a single inline SVG logo as an editable filled path between text siblings', async ({
  page
}) => {
  const extracted = await readFixture(
    page,
    `<article style="font-family:Inter"><p>Before</p><svg width="48" height="32" viewBox="0 0 24 16">
      <path d="M 2 3 H 22 V 13 H 2 Z" fill="#265ac4" />
    </svg><p>After</p></article>`
  )
  const { graph } = extractedPageToGraph(extracted)
  const article = [...graph.getAllNodes()].find((node) => node.name === 'article')
  if (!article) throw new Error('Article is missing')
  const [before, logo, after] = graph.getChildren(article.id)
  expect([before?.name, logo?.name, after?.name]).toEqual(['p', 'svg', 'p'])
  if (!before || !logo || !after) throw new Error('Logo or adjacent text is missing')
  const textInside = (nodeId: string) =>
    graph.getChildren(nodeId).flatMap((node) => graph.getChildren(node.id).map((text) => text.text))
  expect(textInside(before.id)).toEqual(['Before'])
  expect(textInside(after.id)).toEqual(['After'])
  const measuredLogo = extracted.nodes.find((node) => node.tag === 'svg')
  const measuredArticle = extracted.nodes.find((node) => node.tag === 'article')
  if (!measuredLogo || !measuredArticle) throw new Error('Missing source geometry')
  expect(logo).toMatchObject({
    x: measuredLogo.box.x - measuredArticle.box.x,
    y: measuredLogo.box.y - measuredArticle.box.y,
    width: 48,
    height: 32,
    fills: []
  })
  const vector = graph.getChildren(logo.id)[0]
  expect(vector).toMatchObject({
    type: 'VECTOR',
    x: 4,
    y: 6,
    width: 40,
    height: 20,
    fills: [{ type: 'SOLID', color: { r: 38 / 255, g: 90 / 255, b: 196 / 255, a: 1 } }]
  })

  await expectLogoUndoRedo(page, extracted)
})

test('refuses inline SVG that depends on a gradient definition', async ({ page }) => {
  await expect(
    readFixture(
      page,
      `<svg width="48" height="32" viewBox="0 0 24 16">
        <defs><linearGradient id="logo-color">
          <stop stop-color="#265ac4" />
        </linearGradient></defs>
        <path d="M 2 3 H 22 V 13 H 2 Z" fill="url(#logo-color)" />
      </svg>`
    )
  ).rejects.toThrow('Unsupported visible content: svg.')
})

const chevronControls = `
    <style>
      summary { display:flex; align-items:center; column-gap:8px; height:44px; width:200px;
        box-sizing:border-box; padding:2px 9px 4px; border:1px solid #231237;
        color:#231237; list-style:none; white-space:nowrap; font:16px system-ui }
      summary::-webkit-details-marker { display:none }
      summary:not(.control)::after, summary i { content:''; width:6px; height:6px;
        border:solid currentColor; border-width:0 1.5px 1.5px 0; margin-left:4px;
        transform:translateY(-2px) rotate(45deg) }
      details[open] summary::after, details[open] summary i {
        transform:translateY(2px) rotate(225deg) }
      details[open] summary::after, details[open] summary i { box-sizing:border-box }
    </style>
    <details><summary>Menu</summary></details>
    <details open><summary>Wider menu label</summary></details>
  `

test('imports flex chevrons at the painted bounds of equivalent real elements', async ({
  page
}) => {
  const extraction = await readFixture(page, chevronControls)
  const controls = await page.locator('summary').evaluateAll((owners) =>
    owners.map((owner) => {
      const control = document.createElement('i')
      owner.classList.add('control')
      owner.append(control)
      const bounds = control.getBoundingClientRect()
      const parent = owner.getBoundingClientRect()
      return {
        x: bounds.x - parent.x,
        y: bounds.y - parent.y,
        width: bounds.width,
        height: bounds.height,
        border: Number.parseFloat(getComputedStyle(control).borderRightWidth)
      }
    })
  )
  const { graph } = extractedPageToGraph(extraction)
  const chevrons = [...graph.getAllNodes()].filter((layer) => layer.name === '::after')
  expect(chevrons.map((layer) => layer.rotation)).toEqual([45, -135])
  for (const [index, layer] of chevrons.entries()) {
    const control = controls[index]
    expect(layer).toMatchObject({
      type: 'FRAME',
      independentStrokeWeights: true,
      borderTopWeight: 0,
      borderRightWeight: control.border,
      borderBottomWeight: control.border,
      borderLeftWeight: 0
    })
    const painted = getNodeWorldBounds(layer)
    for (const key of ['x', 'y', 'width', 'height'] as const)
      expect(Math.abs(painted[key] - control[key])).toBeLessThan(0.04)
  }
})

test('refuses flex chevrons with other transforms or item layouts', async ({ page }) => {
  await expect(
    readFixture(
      page,
      `
      <style>
        summary { display:flex; align-items:center; column-gap:8px; height:44px;
          list-style:none; white-space:nowrap; }
        summary::after { content:''; width:6px; height:6px; margin-left:4px;
          border:solid; border-width:0 1px 1px 0; transform:translateY(-2px) rotate(45deg); }
        .skew::after { transform:skewX(45deg) }
        .pivot::after { transform-origin:0 0 }
        .wrapping { flex-wrap:wrap }
      </style>
      <details><summary class="skew">Skewed</summary></details>
      <details><summary class="pivot">Pivoted</summary></details>
      <details><summary class="wrapping">Wrapping</summary></details>
    `
    )
  ).rejects.toThrow(/Generated ::after.*\n.*Generated ::after.*\n.*Generated ::after/)
})

test('refuses generated text and rotated or overlapping decorations it cannot preserve', async ({
  page
}) => {
  await expect(
    readFixture(
      page,
      `
    <style>
      article { position:relative; width:160px; height:100px }
      article::before, article::after { position:absolute; display:block; top:10px; left:10px;
        width:40px; height:40px; background:#153246 }
      .rotated::before { content:''; transform:rotate(45deg) }
      .text::after { content:'Generated text' }
      .overlap::before { content:'' }
      .overlap span { display:block; position:absolute; top:10px; left:10px; width:40px; height:40px }
    </style>
    <article class="rotated"></article>
    <article class="text"></article>
    <article class="overlap"><span>Overlap</span></article>
  `
    )
  ).rejects.toThrow(/Generated ::before.*\n.*Generated ::after.*\n.*Generated ::before/)
})
