import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import type { Page } from '@playwright/test'

import { extractedPageToGraph } from '@/app/browser-preview/dom/convert'
import { validateExtractedPage } from '@/app/browser-preview/dom/schema'

import { expect, test } from '#tests/e2e/fixtures'
import { repoPath } from '#tests/helpers/paths'

const extractor = await readFile(repoPath('desktop/src/network/browser/extract.js'), 'utf8')

async function readFixture(page: Page, body: string) {
  const route = '/editable-visibility-fixture'
  await page.route(`**${route}`, (request) =>
    request.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><title>Visibility fixture</title>
      <style>summary{display:block}iframe{width:60px;height:30px}</style>${body}`
    })
  )
  await page.goto(route)
  const requestId = randomUUID()
  const raw: unknown = await page.evaluate(`(${extractor})(${JSON.stringify(requestId)})`)
  return validateExtractedPage(raw, requestId, page.url())
}

test('imports what browsers paint when disclosure content and accessibility text are hidden', async ({
  page
}) => {
  const result = await readFixture(
    page,
    `
    <style>
      .clipped { position:absolute; width:1px; height:1px; clip-path:inset(50%) }
      .collapsed-axis { clip-path:inset(75% 0px 40% 0px) }
      .nav::after { content:'Hidden generated text'; display:none }
      .forced::details-content { content-visibility:visible }
      .skipped { content-visibility:hidden; width:160px; height:60px; background:#14283c }
      .skipped::before { content:'Hidden before text' }
    </style>
    <a class="clipped">Skip this painted result</a>
    <div class="collapsed-axis"><iframe src="about:blank"></iframe></div>
    <h1>Editable heading</h1>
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
  )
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

test('keeps diagnostics for visible clips and currently opened disclosure contents', async ({
  page
}) => {
  await expect(
    readFixture(
      page,
      `
    <div style="clip-path:inset(0px 49% 0px 49%)">Partially clipped image comparison</div>
    <details open><summary>Open menu</summary><iframe src="about:blank"></iframe></details>
    <img src="data:image/png;base64,broken" width="80" height="40">
  `
    )
  ).rejects.toThrow(
    /Unsupported clip-path.*\n.*Unsupported visible content: iframe.*\n.*The image is not loaded/
  )
})
