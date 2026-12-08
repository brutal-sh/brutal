import type { Locator } from '@playwright/test'

import { expectDefined } from '#tests/helpers/assert'
import { CanvasHelper } from '#tests/helpers/canvas'
import { expect, test } from '#tests/helpers/chat/fixture'
import { ChatHarness } from '#tests/helpers/chat/harness'
import { testPath } from '#tests/helpers/paths'

test('the chat composer slides out of the sidebar and keeps its draft and images', async ({
  page
}, testInfo) => {
  const canvas = new CanvasHelper(page)
  const chat = new ChatHarness(page)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/?test')
  await canvas.waitForInit()
  await chat.configureOpenRouter('test-only-key')
  await chat.input.fill('A draft to keep')
  const input = await chat.input.elementHandle()
  const sidebar = page.getByTestId('chat-panel')
  const surface = page.getByTestId('editor-canvas-surface')
  const composer = page.getByTestId('chat-composer-dock')
  const toggle = page.getByRole('button', { name: 'Toggle sidebar', exact: true })
  await expect(sidebar.getByTestId('chat-composer-dock')).toBeVisible()

  await expectComposerSlide(toggle)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(surface.getByTestId('chat-composer-dock')).toBeVisible()
  const canvasBounds = expectDefined(await surface.boundingBox(), 'canvas bounds')
  await expect
    .poll(async () => {
      const bounds = expectDefined(await composer.boundingBox(), 'floating composer bounds')
      return Math.abs(bounds.x + bounds.width / 2 - (canvasBounds.x + canvasBounds.width / 2))
    })
    .toBeLessThan(2)

  const attach = composer.getByRole('button', { name: 'Add image or file', exact: true })
  const prompt = composer.locator('[data-slot="input-group-control"]')
  const controls = composer.locator('[data-slot="input-group-actions"]')
  const compact = expectDefined(await composer.boundingBox(), 'compact composer')
  expect(compact.height).toBeLessThanOrEqual(88)
  const promptBounds = expectDefined(await prompt.boundingBox(), 'prompt bounds')
  const controlsBounds = expectDefined(await controls.boundingBox(), 'control bounds')
  const attachBounds = expectDefined(await attach.boundingBox(), 'attachment button bounds')
  expect(attachBounds.x + attachBounds.width).toBeLessThan(promptBounds.x)
  expect(controlsBounds.x).toBeGreaterThan(promptBounds.x + promptBounds.width)
  const promptCenter = promptBounds.y + promptBounds.height / 2
  const controlsCenter = controlsBounds.y + controlsBounds.height / 2
  expect(Math.abs(promptCenter - controlsCenter)).toBeLessThan(2)
  const modelName = composer.getByTestId('chat-profile-selector').locator('span').first()
  const modelBounds = expectDefined(await modelName.boundingBox(), 'model name bounds')
  expect(modelBounds.width).toBeGreaterThan(24)
  expect(modelBounds.x + modelBounds.width).toBeLessThan(controlsBounds.x)
  await expect(composer).toHaveCSS('border-top-left-radius', '24px')
  await expect(composer).toHaveCSS('padding-bottom', '3px')

  await chat.input.fill('First line\nSecond line\nThird line')
  await expect
    .poll(async () => (await composer.boundingBox())?.height ?? 0)
    .toBeGreaterThan(compact.height)
  await chat.input.fill('A draft to keep')

  const accepted = await composer.evaluate(async (element) => {
    const image = new OffscreenCanvas(8, 8)
    const context = image.getContext('2d')
    if (!context) throw new Error('Could not create an image')
    context.fillStyle = '#08f'
    context.fillRect(0, 0, 8, 8)
    const blob = await image.convertToBlob({ type: 'image/png' })
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([blob], 'dock.png', { type: 'image/png' }))
    const options = { bubbles: true, cancelable: true, dataTransfer }
    element.dispatchEvent(new DragEvent('dragenter', options))
    return !element.dispatchEvent(new DragEvent('drop', options))
  })
  expect(accepted).toBe(true)
  await expect(composer.getByText('dock.png', { exact: true })).toBeVisible()
  await expect(chat.input).toHaveText('A draft to keep')
  await expect(page.getByTestId('chat-input')).toHaveCount(1)

  await page.screenshot({ path: testInfo.outputPath('brutal-composer-floating.png') })

  await page.getByRole('button', { name: 'Toggle inspector', exact: true }).click()
  const inspector = expectDefined(
    await page.getByTestId('properties-panel').boundingBox(),
    'inspector bounds'
  )
  const floating = expectDefined(await composer.boundingBox(), 'composer beside inspector')
  expect(floating.x + floating.width).toBeLessThan(inspector.x)
  await page.getByRole('button', { name: 'Toggle inspector', exact: true }).click()

  await expectComposerSlide(toggle)
  await expect(sidebar.getByTestId('chat-composer-dock')).toBeVisible()

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'off')
  await chat.input.focus()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft')
  expect(await chat.input.evaluate(() => window.getSelection()?.focusOffset)).toBe(14)
  await toggle.click()
  await expect(surface.getByTestId('chat-composer-dock')).toBeVisible()
  await expect(chat.input).toBeFocused()
  expect(await composer.evaluate((element) => element.getAnimations().length)).toBe(0)
  await toggle.click()
  await expect(sidebar.getByTestId('chat-composer-dock')).toBeVisible()
  await expect(chat.input).toBeFocused()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(await input.evaluate((element) => element.isConnected)).toBe(true)
  expect(await composer.evaluate((element) => element.getAnimations().length)).toBe(0)
  await expect(chat.input).toHaveText('A draft to keep')
  await page.keyboard.insertText('!')
  await expect(chat.input).toHaveText('A draft to kee!p')
  await expect(composer.getByText('dock.png', { exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('brutal-composer-in-sidebar.png') })
  canvas.assertNoErrors()
})

test('live layer context follows selection and can be sent without a typed prompt', async ({
  page,
  configuredChat: chat
}) => {
  const nodes = await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Store not available')
    const first = store.graph.createNode('RECTANGLE', store.state.currentPageId, {
      name: 'Hero card',
      width: 120,
      height: 80
    })
    const second = store.graph.createNode('RECTANGLE', store.state.currentPageId, {
      name: 'Footer card',
      x: 160,
      width: 96,
      height: 84
    })
    store.select([first.id])
    return [first.id, second.id]
  })
  const context = page.getByTestId('chat-selection-context')
  await expect(context).toHaveText('Hero card')
  await chat.input.fill('Review this layer')
  await page.getByRole('button', { name: 'Toggle sidebar', exact: true }).click()
  await expect(
    page.getByTestId('editor-canvas-surface').getByTestId('chat-selection-context')
  ).toHaveText('Hero card')
  await page.evaluate((id) => window.openPencil?.getStore?.()?.select([id]), nodes[1])
  await expect(context).toHaveText('Footer card')
  await expect(chat.input).toHaveText('Review this layer')
  await page.evaluate(() => window.openPencil?.getStore?.()?.clearSelection())
  await expect(context).toHaveCount(0)
  await expect(chat.input).toHaveText('Review this layer')
  await chat.input.fill('')
  await expect(chat.sendButton).toBeDisabled()

  await page.evaluate((id) => window.openPencil?.getStore?.()?.select([id]), nodes[1])
  await expect(context).toHaveText('Footer card')
  await expect(chat.sendButton).toBeEnabled()
  await chat.sendButton.click()
  await expect(chat.userMessage().locator('[data-slot="chat-reference"]')).toHaveText('Footer card')
  const sent = page.locator('html')
  await expect(sent).toHaveAttribute(
    'data-last-chat-request',
    new RegExp(encodeURIComponent(nodes[1]))
  )
  await expect(sent).not.toHaveAttribute(
    'data-last-chat-request',
    new RegExp(encodeURIComponent(nodes[0]))
  )
})

test('switching documents keeps each composer draft and its own layer context', async ({
  page,
  configuredChat: chat
}) => {
  const canvas = new CanvasHelper(page)
  const documentTabs = page.getByTestId('tabbar-tab')
  const context = page.getByTestId('chat-selection-context')
  await canvas.drawRect(220, 160, 100, 60)
  await expect(context).toHaveText(/Rectangle/)
  await chat.input.fill('Review the cover')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Add image or file' }).click()
  await (
    await chooser
  ).setFiles({
    name: 'cover-notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Cover notes')
  })
  const notes = page.getByText('cover-notes.txt', { exact: true })
  await expect(notes).toBeVisible()

  await page.getByTestId('tabbar-new').click()
  await expect(documentTabs).toHaveCount(3)
  await canvas.waitForInit()
  await expect(context).toHaveCount(0)
  await expect(chat.input).not.toContainText('Review the cover')
  await expect(chat.sendButton).toBeDisabled()
  await expect(notes).toHaveCount(0)
  await canvas.drawEllipse(220, 160, 100, 60)
  await expect(context).toHaveText(/Ellipse/)
  await chat.input.fill('Review the badge')

  await documentTabs.nth(1).click()
  await expect(context).toHaveText(/Rectangle/)
  await expect(chat.input).toHaveText('Review the cover')
  await expect(notes).toBeVisible()

  await documentTabs.nth(2).click()
  await expect(context).toHaveText(/Ellipse/)
  await expect(chat.input).toHaveText('Review the badge')
  await expect(notes).toHaveCount(0)
  await chat.sendButton.click()
  await expect(chat.userMessage().locator('[data-slot="chat-reference"]')).toHaveText(/Ellipse/)
  const sent = page.locator('html')
  await expect(sent).toHaveAttribute('data-last-chat-request', /Review the badge.*Ellipse/s)
  await expect(sent).not.toHaveAttribute('data-last-chat-request', /Review the cover|Rectangle/)
})

test('leaving a document during image preparation restores the unsent draft', async ({
  page,
  configuredChat: chat
}) => {
  const canvas = new CanvasHelper(page)
  const tabs = page.getByTestId('tabbar-tab')
  await page.getByTestId('tabbar-new').click()
  await expect(tabs).toHaveCount(3)
  await tabs.nth(1).click()
  await canvas.waitForInit()
  await canvas.drawRect(220, 160, 100, 60)
  const context = page.getByTestId('chat-selection-context')
  await expect(context).toHaveText(/Rectangle/)
  const prompt = 'Review the cover image'
  await chat.input.fill(prompt)
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Add image or file' }).click()
  await (await chooser).setFiles(testPath('fixtures/vectorize/pilot_avatar.png'))
  const file = page.getByText('pilot_avatar.png', { exact: true })
  await expect(file).toBeVisible()

  const preparing = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  const returned = Promise.withResolvers<undefined>()
  await page.route('https://openrouter.ai/api/v1/chat/completions', async (route) => {
    preparing.resolve(undefined)
    await release.promise
    try {
      await route.fallback()
    } finally {
      returned.resolve(undefined)
    }
  })
  try {
    await chat.sendButton.click()
    await preparing.promise
    await expect(chat.userMessage()).toContainText(prompt)
    await tabs.nth(2).click()
    await expect(context).toHaveCount(0)
    await expect(chat.userMessage()).toHaveCount(0)
  } finally {
    release.resolve(undefined)
  }
  await returned.promise
  const sent = page.locator('html[data-last-chat-request]')
  await expect(sent).toHaveCount(0)
  await tabs.nth(1).click()
  await expect(context).toHaveText(/Rectangle/)
  await expect(chat.input).toHaveText(prompt)
  await expect(file).toBeVisible()
  await expect(chat.userMessage()).toHaveCount(0)

  await chat.sendButton.click()
  await expect(sent).toHaveAttribute('data-last-chat-request', /Review the cover image.*Rectangle/s)
  await expect(page.getByTestId('chat-message-user')).toHaveCount(1)
})

test('the centered composer switches recent chats and reopens their transcript', async ({
  page,
  configuredChat: chat
}, testInfo) => {
  const canvas = page.getByTestId('editor-canvas-surface')
  const composer = canvas.getByTestId('chat-composer-dock')
  const toggle = page.getByRole('button', { name: 'Toggle sidebar', exact: true })
  const sidebar = page.getByTestId('chat-panel')
  const firstChat = 'Plan the homepage'
  const secondChat = 'Review the navigation'
  const thirdChat = 'Choose a color palette'
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('button', { name: 'Main menu', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Toggle Light/Dark mode', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

  await chat.submit(firstChat)
  await expect(chat.assistantMessage()).toBeVisible()
  await toggle.click()
  await expect(composer.getByRole('button', { name: 'Chat history' })).toHaveText(firstChat)

  const newChat = composer.getByRole('button', { name: 'New chat', exact: true })
  await newChat.click()
  const history = composer.getByRole('button', { name: 'Chat history', exact: true })
  await expect(history).toHaveText('New chat')
  await chat.submit(secondChat)
  await expect(history).toHaveText(secondChat)
  await newChat.click()
  await expect(history).toHaveText('New chat')
  await page.mouse.move(0, 0)
  await composer.screenshot({ path: testInfo.outputPath('new-chat-reference.png') })
  await chat.submit(thirdChat)
  await expect(history).toHaveText(thirdChat)
  const recent = composer.getByRole('button', { name: firstChat, exact: true })
  await expect(recent).toBeVisible()
  await recent.press('Enter')
  await expect(history).toHaveText(firstChat)
  await expect(history).toBeFocused()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(composer.getByRole('button', { name: secondChat, exact: true })).toBeVisible()
  await expect(composer.getByRole('button', { name: thirdChat, exact: true })).toBeVisible()
  await history.blur()
  await page.mouse.move(0, 0)
  await page.screenshot({ path: testInfo.outputPath('brutal-centered-recent-chats.png') })
  await composer.screenshot({ path: testInfo.outputPath('brutal-composer.png') })

  await composer.getByRole('button', { name: 'Conversation actions' }).click()
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible()
  const dock = expectDefined(await composer.boundingBox(), 'floating composer bounds')
  const options = expectDefined(await page.getByRole('menu').boundingBox(), 'chat menu bounds')
  await page.screenshot({
    path: testInfo.outputPath('brutal-composer-menu.png'),
    clip: {
      x: dock.x - 16,
      y: options.y - 16,
      width: dock.width + 32,
      height: dock.y + dock.height - options.y + 32
    }
  })
  await page.getByRole('menuitem', { name: 'Rename' }).press('Enter')
  const rename = composer.getByRole('textbox', { name: 'Conversation title' })
  await expect(rename).toBeFocused()
  await rename.fill('Homepage planning')
  await rename.press('Enter')
  await expect(history).toHaveText('Homepage planning')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  const actions = composer.getByRole('button', { name: 'Conversation actions' })
  await expect(actions).toBeFocused()
  await actions.press('Enter')
  await page.getByRole('menuitem', { name: 'Chat history' }).click()
  const search = page.getByRole('textbox', { name: 'Search conversations…' })
  await expect(search).toBeVisible()
  await search.fill('navigation')
  await page
    .getByRole('dialog', { name: 'Chat history' })
    .getByRole('button', {
      name: secondChat,
      exact: true
    })
    .click()
  await expect(history).toHaveText(secondChat)
  await expect(
    composer.getByRole('button', { name: 'Homepage planning', exact: true })
  ).toBeVisible()
  await composer.getByRole('button', { name: 'Open conversation', exact: true }).click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(sidebar.getByTestId('chat-message-user').last()).toContainText(secondChat)
  await expect(chat.assistantMessage()).toBeVisible()
})

test('history copies a chat and its document into an unsent draft', async ({
  page,
  configuredChat: chat,
  browserName
}, testInfo) => {
  test.skip(browserName !== 'chromium', 'Browser clipboard permissions are exercised in Chromium.')
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const canvas = page.getByTestId('editor-canvas-surface')
  const composer = canvas.getByTestId('chat-composer-dock')
  const toggle = page.getByRole('button', { name: 'Toggle sidebar', exact: true })
  const title = 'Plan reference workflow'
  const otherTitle = 'Review the layout'

  await chat.submit(title)
  await expect(chat.assistantMessage()).toBeVisible()
  await toggle.click()
  const history = composer.getByRole('button', { name: 'Chat history', exact: true })
  await composer.getByRole('button', { name: 'New chat', exact: true }).click()
  await chat.submit(otherTitle)
  await expect(history).toHaveText(otherTitle)

  const readClipboard = () => page.evaluate(() => navigator.clipboard.readText())
  const historyDialog = page.getByRole('dialog', { name: 'Chat history' })
  const copyActions = historyDialog.getByRole('button', {
    name: `Reference actions for ${title}`
  })
  await history.click()
  await copyActions.click()
  await page.getByRole('menuitem', { name: 'Copy chat reference' }).click()
  await expect
    .poll(readClipboard)
    .toMatch(/^\[Plan reference workflow\]\(brutal:\/\/chat\/[\da-f-]+\)$/)

  await chat.input.click()
  await chat.input.press('ControlOrMeta+V')
  const chatChip = chat.input.locator('[data-reference-kind="chat"]')
  await expect(chatChip).toHaveText(title)
  await expect(chatChip).toHaveAttribute('data-present', 'true')

  await history.click()
  await copyActions.press('Enter')
  await page.getByRole('menuitem', { name: 'Copy document reference' }).press('Enter')
  await expect.poll(readClipboard).toMatch(/^\[.+\]\(brutal:\/\/document\/[\da-f]{64}\)$/)
  await chat.input.press('End')
  await page.keyboard.insertText(' ')
  await chat.input.press('ControlOrMeta+V')
  const documentChip = chat.input.locator('[data-reference-kind="document"]')
  await expect(documentChip).toHaveText('Untitled')
  await expect(documentChip).toHaveAttribute('data-present', 'true')
  await expect(documentChip).not.toHaveText(title)

  await history.click()
  await historyDialog.getByRole('button', { name: title, exact: true }).click()
  await expect(history).toHaveText(title)
  await expect(chatChip).toHaveText(title)
  await expect(documentChip).toBeVisible()
  await composer.getByRole('button', { name: 'Conversation actions' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  const confirm = page.getByRole('alertdialog')
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(chatChip).toHaveAttribute('data-present', 'false')
  await expect(chatChip).toHaveText(title)
  await expect(documentChip).toHaveAttribute('data-present', 'true')
  await composer.screenshot({ path: testInfo.outputPath('unsent-history-references.png') })
})

test('canvas composer keeps its prompt, actions and canvas zoom reachable at compact widths', async ({
  page,
  configuredChat
}) => {
  await configuredChat.input.fill('Draft')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('button', { name: 'Toggle sidebar', exact: true }).click()
  const composer = page.getByTestId('editor-canvas-surface').getByTestId('chat-composer-dock')
  const prompt = composer.locator('[data-slot="input-group-control"]')
  const actions = composer.locator('[data-slot="input-group-actions"]')
  for (const contentWidth of [360, 479, 480]) {
    await composer.evaluate((element, width) => {
      element.style.boxSizing = 'content-box'
      element.style.width = width + 'px'
    }, contentWidth)
    const input = expectDefined(await prompt.boundingBox(), 'prompt bounds')
    const controls = expectDefined(await actions.boundingBox(), 'send bounds')
    if (contentWidth < 480) expect(controls.y).toBeGreaterThanOrEqual(input.y + input.height)
    else expect(controls.x).toBeGreaterThanOrEqual(input.x + input.width)
    await composer.getByTestId('chat-profile-selector').click({ trial: true })
    await configuredChat.sendButton.click({ trial: true })
    await expect(configuredChat.input).toHaveText('Draft')
  }
  await composer.evaluate((element) => {
    element.style.removeProperty('box-sizing')
    element.style.removeProperty('width')
  })
  await page.setViewportSize({ width: 560, height: 400 })
  await page.getByTestId('mobile-ribbon-ai').click()
  await expect(configuredChat.input).toBeVisible()
  await expect(configuredChat.input).toHaveText('Draft')
  const zoom = page.getByTestId('zoom-dropdown-trigger')
  const initialZoom = Number.parseFloat(await zoom.innerText())
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await expect
    .poll(async () => Number.parseFloat(await zoom.innerText()))
    .toBeGreaterThan(initialZoom)
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click()
  await expect.poll(async () => Number.parseFloat(await zoom.innerText())).toBe(initialZoom)
  await expect(configuredChat.input).toHaveText('Draft')
})

test('reasoning effort stays legible when the composer moves out of the sidebar', async ({
  page,
  configuredChat
}, testInfo) => {
  await expect(configuredChat.input).toBeVisible()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const composer = page.getByTestId('chat-composer-dock')
  const effort = composer.getByRole('combobox', { name: /^Thinking level:/ })
  const meterSelector = '[data-slot="thinking-meter"]'
  const meter = effort.locator(meterSelector)
  const toggle = page.getByRole('button', { name: 'Toggle sidebar', exact: true })

  await effort.click()
  const menu = page.getByRole('listbox')
  const extraHigh = menu.getByRole('option', { name: 'Extra high', exact: true })
  const menuBars = extraHigh.locator(`${meterSelector} [data-filled="true"]`)
  await expect(menuBars).toHaveCount(5)
  const menuWidths = await barWidths(menuBars)
  await extraHigh.click()
  await expect(effort).toHaveAccessibleName('Thinking level: Extra high')
  const selectedBars = meter.locator('[data-filled="true"]')
  await expect(selectedBars).toHaveCount(5)
  const triggerWidths = await barWidths(selectedBars)
  expect(triggerWidths.every((width) => width > 0)).toBe(true)
  expect(menuWidths).toEqual(triggerWidths)

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(selectedBars).toHaveCount(5)
  expect(await barWidths(selectedBars)).toEqual(triggerWidths)
  await composer.screenshot({ path: testInfo.outputPath('effort-compact-extra-high.png') })

  await effort.click()
  await menu.screenshot({ path: testInfo.outputPath('effort-menu-all-levels.png') })
  const off = menu.getByRole('option', { name: 'Off', exact: true })
  const providerDefault = menu.getByRole('option', { name: 'Default', exact: true })
  const icon = `${meterSelector} svg`
  const offGlyph = await off.locator(icon).innerHTML()
  const defaultGlyph = await providerDefault.locator(icon).innerHTML()
  expect(offGlyph).not.toEqual(defaultGlyph)
  await off.click()
  await expect(effort).toHaveAccessibleName('Thinking level: Off')
  expect(await meter.locator('svg').innerHTML()).toEqual(offGlyph)
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(effort).toHaveAccessibleName('Thinking level: Off')
  expect(await meter.locator('svg').innerHTML()).toEqual(offGlyph)
})

function barWidths(bars: Locator) {
  return bars.evaluateAll((elements) =>
    elements.map((element) => element.getBoundingClientRect().width)
  )
}

async function expectComposerSlide(toggle: Locator) {
  // Sample the whole move, including frames before the locator becomes stable.
  const { from, to, positions } = await toggle.evaluate(async (button) => {
    const composer = document.querySelector('[data-test-id="chat-composer-dock"]')
    if (!(button instanceof HTMLButtonElement) || !composer) {
      throw new Error('Could not find the sidebar toggle or composer')
    }
    const from = composer.getBoundingClientRect().x
    const positions: number[] = []
    button.click()
    for (let frame = 0; frame < 35; frame++) {
      await new Promise(requestAnimationFrame)
      positions.push(composer.getBoundingClientRect().x)
    }
    return { from, to: composer.getBoundingClientRect().x, positions }
  })
  const left = Math.min(from, to)
  const right = Math.max(from, to)
  expect(positions.some((x) => x > left + 5 && x < right - 5)).toBe(true)
}
