import { strict as assert } from 'node:assert'
import { createServer } from 'node:http'

import { OPEN_PENCIL_PLUGIN_DATA, pluginDataEntry } from '@open-pencil/scene-graph/plugin-data'

import { ensureNativeEditorReady } from '#tests/helpers/tauri/editor-snapshot'

it('keeps an exposed canvas browser animating at its original viewport size', async function () {
  if (process.platform !== 'darwin') this.skip()

  let loads = 0
  let frames = 0
  let viewport = ''
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://fixture.test')
    if (url.pathname === '/frame') {
      frames++
      viewport = url.searchParams.get('viewport') ?? ''
      response.end()
      return
    }
    if (url.pathname !== '/view') {
      response.writeHead(404).end()
      return
    }
    loads++
    response.writeHead(200, { 'Content-Type': 'text/html' })
    response.end(`<!doctype html><title>Canvas browser fixture</title><p id="clock"></p>
      <script>
        let frame = 0
        function paint() {
          document.getElementById('clock').textContent = String(++frame)
          if (frame % 8 === 0) fetch('/frame?viewport=' + innerWidth + ',' + innerHeight)
          requestAnimationFrame(paint)
        }
        requestAnimationFrame(paint)
      </script>`)
  })
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  const location = server.address()
  assert.ok(location && typeof location !== 'string')

  try {
    await ensureNativeEditorReady()
    const url = `http://127.0.0.1:${location.port}/view`
    await browser.execute(
      (entry) => {
        const store = window.openPencil?.getStore?.()
        if (!store) throw new Error('Missing canvas editor')
        store.graph.createNode('FRAME', store.state.currentPageId, {
          name: 'Clipped browser',
          x: -180,
          y: -90,
          width: 360,
          height: 180,
          fills: [],
          pluginData: [entry]
        })
        store.clearSelection()
        store.centerOn(0, 0, 1)
        store.requestRender()
      },
      pluginDataEntry(OPEN_PENCIL_PLUGIN_DATA.canvasBrowserUrl, url)
    )
    await $('button=Open browser').click()
    await browser.waitUntil(() => frames >= 2, { timeoutMsg: 'Initial browser did not render' })
    assert.equal(viewport, '360,148')

    await browser.execute(() => {
      const store = window.openPencil?.getStore?.()
      const canvas = document.querySelector('canvas')
      if (!store || !canvas) throw new Error('Missing canvas editor')
      // Move the right side past the canvas boundary and leave an exposed strip.
      store.centerOn(-canvas.clientWidth / 2 - 60, 0, 1)
    })
    const before = frames
    await browser.waitUntil(() => frames >= before + 8, {
      timeoutMsg: 'The partly exposed browser stopped animating'
    })
    assert.equal(viewport, '360,148')
    assert.equal(loads, 1)

    const reveal = $('button[aria-label="Bring browser into view"]')
    await reveal.click()
    await reveal.waitForDisplayed({ reverse: true })
    assert.equal(loads, 1)
  } finally {
    server.close()
  }
})
