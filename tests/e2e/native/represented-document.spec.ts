import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  createNativeLayerFixture,
  ensureNativeEditorReady
} from '#tests/helpers/tauri/editor-snapshot'
import { invokeNative } from '#tests/helpers/tauri/invoke'

async function expectRepresentedPath(path: string | null) {
  await browser.waitUntil(
    async () => (await invokeNative<string | null>('native_test_represented_document')) === path,
    { timeoutMsg: `The window should represent ${path ?? 'no file'}` }
  )
}

async function saveFixture(path: string) {
  await createNativeLayerFixture()
  const saved = await browser.execute(
    (path) => window.openPencil?.getStore?.().saveFigFileToPath(path),
    path
  )
  assert.equal(saved, true)
  await expectRepresentedPath(path)
}

describe('native Mac document URL', () => {
  if (process.platform !== 'darwin') return

  it('follows saved tabs and clears for Home and an unsaved draft', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'openpen-represented-document-'))
    const alpha = join(directory, 'Alpha Space.pen')
    const bravo = join(directory, 'Bravo #2.pen')
    const newDesign = () => $('button[data-test-id="tabbar-new"]')
    const alphaTab = () => $('//*[@role="tab" and normalize-space(.)="Alpha Space"]')
    const bravoTab = () => $('//*[@role="tab" and normalize-space(.)="Bravo #2"]')
    try {
      await invokeNative('plugin:window|show', { label: 'main' })
      await ensureNativeEditorReady()
      await expectRepresentedPath(null)

      await saveFixture(alpha)
      await newDesign().click()
      await expectRepresentedPath(null)
      await saveFixture(bravo)

      await alphaTab().click()
      await expectRepresentedPath(alpha)
      await bravoTab().click()
      await expectRepresentedPath(bravo)
      await $('[role="tab"][aria-label="Home"]').click()
      await expectRepresentedPath(null)
      await bravoTab().click()
      await expectRepresentedPath(bravo)
      await newDesign().click()
      await expectRepresentedPath(null)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
