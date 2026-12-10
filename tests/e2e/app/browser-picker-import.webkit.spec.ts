import { randomUUID } from 'node:crypto'

import { extractedPageToGraph } from '@/app/browser-preview/dom/convert'
import { validateExtractedPage } from '@/app/browser-preview/dom/schema'

import { extractScript } from '#tests/helpers/browser/extract-script'
import { control, installPicker } from '#tests/helpers/browser/picker'

import { expect, test } from '../fixtures'

test.beforeEach(installPicker)

test('only opts the selected button into HTML metadata and excludes form values', async ({
  page
}) => {
  await page.locator('body').evaluate((body) => {
    body.innerHTML = `<style>button { appearance:none; border:0; font:16px Arial; background:#4573ff; color:white; padding:12px }</style>
      <button id="qa-save" data-qa-action="save" aria-label="Save test"
      data-pencil-pick-id="forged" data-type="forged" data-tag="forged" data-source-url="forged"
      data-html-id="forged" data-href="forged" data-token="private-marker" value="excluded-value">Save</button>
      <input type="password" value="excluded-password">`
  })
  await control(page, 'start')
  await page.locator('#qa-save').click()
  for (const enabled of [false, true]) {
    const requestId = randomUUID()
    const response = await page.evaluate<unknown>(
      `(${extractScript})(${JSON.stringify(requestId)}, true, 'extract', location.href, false, null, ${enabled})`
    )
    expect(JSON.stringify(response)).not.toMatch(
      /excluded-password|private-marker|excluded-value|forged/
    )
    const extracted = validateExtractedPage(response, requestId, page.url(), undefined, enabled)
    expect(extracted.nodes[0]?.attributes).toEqual(
      enabled ? { htmlId: 'qa-save', qaAction: 'save' } : undefined
    )
    expect(extracted.nodes[1]?.attributes).toBeUndefined()
  }
})

test('captures explicit OpenType settings on a page and a picked element', async ({ page }) => {
  await page.locator('body').evaluate((body) => {
    body.innerHTML = `<section>
      <div style="font-feature-settings:'tnum' 1">1111</div>
      <div style="font-feature-settings:'liga' off">office</div>
      <div>default</div>
      <div style="font-feature-settings:'abc' 1">invalid</div>
    </section>`
  })
  await control(page, 'start')
  await page.locator('section').click({ position: { x: 8, y: 8 } })
  for (const selected of [false, true]) {
    const requestId = randomUUID()
    const response = await page.evaluate<unknown>(
      `(${extractScript})(${JSON.stringify(requestId)}, ${selected})`
    )
    const { nodes } = validateExtractedPage(response, requestId, page.url())
    const runs = nodes.filter((node) => node.type === 'text')
    expect(runs.map((node) => node.style['font-feature-settings'])).toEqual([
      '"tnum"',
      '"liga" 0',
      undefined,
      undefined
    ])
  }
})

test('clips a selected vertical list at its measured scroll position', async ({ page }) => {
  await page.locator('body').evaluate((body) => {
    body.innerHTML = `<style>
      #list { width:220px; padding-left:20px; height:80px; overflow:hidden auto }
      #list div { height:40px }
    </style><div id="list"><div>ALPHA</div><div>BRAVO</div><div>CHARLIE</div></div>`
  })
  const list = page.locator('#list')
  await control(page, 'start')
  await list.click({ position: { x: 10, y: 30 } })
  const extract = async () => {
    const requestId = randomUUID()
    const response = await page.evaluate<unknown>(
      `(${extractScript})(${JSON.stringify(requestId)}, true)`
    )
    return validateExtractedPage(response, requestId, page.url())
  }
  for (const offset of [40, 0]) {
    await list.evaluate((element, top) => element.scrollTo(0, top), offset)
    const { graph, root } = extractedPageToGraph(await extract())
    const container = graph.getChildren(root.id)[0]
    expect(container).toMatchObject({ width: 240, height: 80, clipsContent: true })
    const rows = graph.getChildren(container.id)
    expect(rows.map((row) => row.y)).toEqual([0 - offset, 40 - offset, 80 - offset])
    const visible = rows.filter((row) => row.y >= 0 && row.y < container.height)
    expect(visible.map((row) => graph.getChildren(row.id)[0]?.name)).toEqual(
      offset ? ['BRAVO', 'CHARLIE'] : ['ALPHA', 'BRAVO']
    )
  }
  await list.evaluate((element) => {
    element.style.overflow = 'auto'
    element.style.width = '10px'
    element.scrollLeft = 5
  })
  await expect(extract()).rejects.toThrow('Scrolled or independently clipped')
})

test('extracts only the selected subtree at its own origin and rejects a removed selection', async ({
  page
}) => {
  await control(page, 'start')
  await page.getByText('Selected paragraph', { exact: true }).click()
  const requestId = randomUUID()
  const response = await page.evaluate<unknown>(
    `(${extractScript})(${JSON.stringify(requestId)}, true)`
  )
  const extracted = validateExtractedPage(response, requestId, page.url())
  expect(extracted.width).toBe(200)
  expect(extracted.height).toBe(50)
  expect(extracted.nodes[0]?.box).toEqual({ x: 0, y: 0, width: 200, height: 50 })
  expect(extracted.nodes.filter((node) => node.type === 'text').map((node) => node.text)).toEqual([
    'Selected paragraph'
  ])
  expect(JSON.stringify(extracted)).not.toContain('excluded-password')
  await page.evaluate(() => document.getElementById('first')?.remove())
  const removed = await page.evaluate<unknown>(
    `(${extractScript})(${JSON.stringify(requestId)}, true)`
  )
  expect(() => validateExtractedPage(removed, requestId, page.url())).toThrow()
})

test('picks the visible shadow child and imports just that element', async ({ page }) => {
  await page.locator('section').evaluate((section) => {
    const host = document.createElement('qa-panel')
    host.innerHTML = '<p id="assigned" slot="detail">Assigned detail</p>'
    host.attachShadow({ mode: 'open' }).innerHTML =
      '<article><h2 id="headline">Shadow heading</h2><slot name="detail"></slot>' +
      '<p id="sibling">Other shadow content</p></article>'
    section.append(host)

    const opaque = document.createElement('opaque-panel')
    opaque.attachShadow({ mode: 'closed' }).innerHTML = '<p>Hidden original is visible here</p>'
    section.append(opaque)
  })
  await control(page, 'start')
  await page.getByRole('heading', { name: 'Shadow heading' }).click()
  const picked = (await control(page, 'context')).pick
  expect(picked?.id).toBe('headline')
  expect(picked?.path.map(({ tag }) => tag)).toEqual([
    'body',
    'section',
    'qa-panel',
    'article',
    'h2'
  ])
  expect(picked?.selector).toBeUndefined()

  const requestId = randomUUID()
  const response = await page.evaluate<unknown>(
    `(${extractScript})(${JSON.stringify(requestId)}, true)`
  )
  const extracted = validateExtractedPage(response, requestId, page.url())
  expect(extracted.nodes.filter(({ type }) => type === 'text').map(({ text }) => text)).toEqual([
    'Shadow heading'
  ])

  await page.keyboard.press('ArrowRight')
  const assigned = (await control(page, 'context')).pick
  expect(assigned?.id).toBe('assigned')
  if (!assigned?.selector) throw new Error('Assigned light-DOM element has no document selector')
  await expect(page.locator(assigned.selector)).toHaveText('Assigned detail')
  await page.keyboard.press('ArrowRight')
  expect((await control(page, 'read')).pick?.id).toBe('sibling')
  await page.keyboard.press('ArrowUp')
  expect((await control(page, 'read')).pick?.tag).toBe('article')
  await page.keyboard.press('ArrowUp')
  expect((await control(page, 'read')).pick?.tag).toBe('qa-panel')
  await page.keyboard.press('ArrowDown')
  expect((await control(page, 'read')).pick?.tag).toBe('article')

  await page.locator('opaque-panel').click()
  expect((await control(page, 'read')).pick?.tag).toBe('opaque-panel')
})

test('preserves the shadow child as the source of a trusted browser drag', async ({ page }) => {
  await page.locator('section').evaluate((section) => {
    const panel = document.createElement('qa-panel')
    panel.attachShadow({ mode: 'open' }).innerHTML =
      '<p>Drag this shadow paragraph</p><p>Keep this sibling on the page</p>'
    const destination = document.createElement('div')
    destination.id = 'destination'
    destination.style.cssText = 'height:100px;margin-top:24px'
    destination.addEventListener('dragover', (event) => {
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    })
    destination.addEventListener('drop', (event) => {
      event.preventDefault()
      destination.textContent = event.dataTransfer?.getData('text/plain') ?? ''
    })
    section.append(panel, destination)
  })
  const token = randomUUID()
  await control(page, 'start', undefined, token)
  const destination = page.locator('#destination')
  await page.getByText('Drag this shadow paragraph', { exact: true }).dragTo(destination)
  await expect(destination).toHaveText(`brutal-element:${token}`)

  const requestId = randomUUID()
  const response = await page.evaluate<unknown>(
    `(${extractScript})(${JSON.stringify(requestId)}, true, 'extract', location.href, false, ${JSON.stringify(token)})`
  )
  const extracted = validateExtractedPage(response, requestId, page.url())
  expect(extracted.nodes.filter(({ type }) => type === 'text').map(({ text }) => text)).toEqual([
    'Drag this shadow paragraph'
  ])
})

test('explicit page import ignores a live selection and expired selection import cannot fall back to the page', async ({
  page
}) => {
  await page.locator('input').evaluate((element) => element.remove())
  await control(page, 'start')
  await page.getByText('Selected paragraph', { exact: true }).click()
  const requestId = randomUUID()
  const full = await page.evaluate<unknown>(
    `(${extractScript})(${JSON.stringify(requestId)}, false)`
  )
  const extracted = validateExtractedPage(full, requestId, page.url())
  expect(extracted.nodes.filter((node) => node.type === 'text').map((node) => node.text)).toEqual([
    'Selected paragraph',
    'Other element'
  ])
  await control(page, 'stop')
  const expired = await page.evaluate<unknown>(
    `(${extractScript})(${JSON.stringify(requestId)}, true)`
  )
  expect(() => validateExtractedPage(expired, requestId, page.url())).toThrow()
})
