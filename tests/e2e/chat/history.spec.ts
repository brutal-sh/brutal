import { test, expect } from '#tests/helpers/chat/fixture'

test('multiple conversations preserve messages and manual titles', async ({
  configuredChat: chat,
  page
}) => {
  await chat.submit('Create the first dashboard')
  await expect(chat.assistantMessage()).toBeVisible()
  await page.getByRole('button', { name: 'New chat', exact: true }).first().click()
  await expect(chat.input).toBeVisible()
  await expect(page.getByTestId('chat-message-user')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Conversation actions' })).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: 'All chats' })).toHaveCount(0)
  await chat.submit('Create the second dashboard')
  await expect(chat.assistantMessage()).toBeVisible()
  await page.getByRole('tab', { name: 'Chat history', exact: true }).click()
  const history = page.getByRole('tabpanel', { name: 'Chat history', exact: true })
  const first = history.getByRole('button', { name: 'Create the first dashboard', exact: true })
  const second = history.getByRole('button', { name: 'Create the second dashboard', exact: true })
  await expect(second).toHaveAttribute('aria-current', 'true')
  await history.getByRole('textbox', { name: 'Search conversations…' }).fill('first dashboard')
  await expect(second).toHaveCount(0)
  await first.press('Enter')
  await expect(page.getByRole('tabpanel', { name: 'Chat', exact: true })).toBeFocused()
  await expect(chat.userMessage()).toContainText('Create the first dashboard')
  const actions = page.getByRole('button', { name: 'Conversation actions' })
  const triggerBox = await actions.boundingBox()
  await actions.click()
  const menu = page.getByRole('menu')
  // Measure where the menu settles, not a frame of its entrance.
  await menu.evaluate(async (element) => {
    await Promise.all(element.getAnimations().map((animation) => animation.finished))
  })
  const menuBox = await menu.boundingBox()
  expect(triggerBox).not.toBeNull()
  expect(menuBox).not.toBeNull()
  if (!triggerBox || !menuBox) throw new Error('Missing menu geometry')
  expect(Math.abs(menuBox.x + menuBox.width - triggerBox.x - triggerBox.width)).toBeLessThan(2)
  expect(Math.abs(menuBox.y - triggerBox.y - triggerBox.height - 6)).toBeLessThan(2)
  const rename = page.getByRole('menuitem', { name: 'Rename', exact: true })
  const title = page.getByRole('textbox', { name: 'Conversation title' })
  const save = page.getByRole('button', { name: 'Save', exact: true })
  const chatHistory = page.getByRole('button', { name: 'Chat history', exact: true })
  await rename.click()
  await expect(title).toBeFocused()
  await title.fill('   ')
  await expect(save).toBeDisabled()
  await title.fill('Discard this title')
  await title.press('Escape')
  await expect(title).toHaveCount(0)
  await expect(chatHistory).toContainText('Create the first dashboard')
  await expect(actions).toBeFocused()

  await actions.press('Enter')
  await rename.click()
  await title.fill('First design')
  await title.press('Enter')
  await expect(chatHistory).toContainText('First design')
  await expect(actions).toBeFocused()

  await page.reload()
  await chat.chatTab.click()
  await chatHistory.click()
  await page.getByRole('button', { name: 'All documents', exact: true }).click()
  await expect(page.getByRole('button', { name: /^Create the second dashboard/ })).toBeVisible()
  await page.getByRole('button', { name: /^First design/ }).click()
  await expect(chatHistory).toContainText('First design')
  await expect(chat.userMessage()).toContainText('Create the first dashboard')
  await expect(chat.assistantMessage()).toBeVisible()
})

test('saved transcripts remain readable after reload without provider setup', async ({
  configuredChat: chat,
  page
}) => {
  await chat.submit('A durable conversation')
  await expect(chat.assistantMessage()).toBeVisible()
  await page.getByRole('button', { name: 'New chat', exact: true }).first().click()
  await page.reload()
  await chat.chatTab.click()
  await page.getByRole('button', { name: 'Chat history', exact: true }).click()
  await page.getByRole('button', { name: 'All documents', exact: true }).click()
  await page.getByRole('button', { name: /A durable conversation/ }).click()
  await expect(chat.userMessage()).toContainText('A durable conversation')
  await expect(chat.assistantMessage()).toBeVisible()
})

test('a saved conversation can return to its open source document', async ({
  configuredChat: chat,
  page
}) => {
  const tabs = page.locator('[data-slot="document-tab-scroller"]').getByRole('tab')
  const source = tabs.first()
  await chat.submit('Source document conversation')
  await expect(chat.assistantMessage()).toBeVisible()

  await page.getByRole('button', { name: 'New design', exact: true }).click()
  const current = tabs.nth(1)
  await expect(current).toHaveAttribute('aria-selected', 'true')
  await expect(chat.input).toBeVisible()
  await chat.input.fill('Current document draft')
  await page.getByRole('button', { name: 'Chat history', exact: true }).click()
  await page.getByRole('button', { name: 'All documents', exact: true }).click()
  await page.getByRole('button', { name: /^Source document conversation/ }).click()

  await expect(current).toHaveAttribute('aria-selected', 'true')
  await expect(chat.userMessage()).toContainText('Source document conversation')
  await expect(chat.input).toBeHidden()
  await page.getByRole('button', { name: 'Open source document', exact: true }).click()

  await expect(source).toHaveAttribute('aria-selected', 'true')
  await expect(chat.userMessage()).toContainText('Source document conversation')
  await expect(chat.input).toBeVisible()
  await current.click()
  await expect(chat.input).toHaveText('Current document draft')
})

test('switching running direct chats retains both replies and stops only the selected chat', async ({
  configuredChat: chat,
  page
}) => {
  await page.evaluate(() => {
    const setTransport = window.openPencil?.setChatTransport
    if (!setTransport) throw new Error('Chat transport unavailable')
    const active = new Set<string>()
    const record = () => {
      document.documentElement.dataset.activeTestReplies = [...active].sort().join(',')
    }
    setTransport(() => ({
      async sendMessages({ messages, abortSignal }) {
        const part = messages.at(-1)?.parts.find((candidate) => candidate.type === 'text')
        const text = part?.type === 'text' ? part.text : ''
        return new ReadableStream({
          start(controller) {
            active.add(text)
            record()
            controller.enqueue({ type: 'text-start', id: text })
            controller.enqueue({ type: 'text-delta', id: text, delta: 'Holding ' + text })
            abortSignal?.addEventListener(
              'abort',
              () => {
                active.delete(text)
                record()
                controller.close()
              },
              { once: true }
            )
          }
        })
      },
      async reconnectToStream() {
        return null
      }
    }))
  })

  const receipts = page.locator('html')
  const stop = page.getByTestId('chat-stop-button')
  await chat.submit('First reply')
  await expect(receipts).toHaveAttribute('data-active-test-replies', 'First reply')
  await expect(chat.assistantMessage()).toContainText('Holding First reply')

  await page.getByRole('button', { name: 'New chat', exact: true }).first().click()
  await expect(chat.userMessage()).toHaveCount(0)
  await chat.submit('Second reply')
  await expect(chat.assistantMessage()).toContainText('Holding Second reply')
  await expect(receipts).toHaveAttribute('data-active-test-replies', 'First reply,Second reply')

  await stop.click()
  await expect(receipts).toHaveAttribute('data-active-test-replies', 'First reply')
  await page.getByRole('tab', { name: 'Chat history', exact: true }).click()
  const history = page.getByRole('tabpanel', { name: 'Chat history', exact: true })
  await history.getByRole('button', { name: 'First reply', exact: true }).click()
  await expect(chat.assistantMessage()).toContainText('Holding First reply')
  await expect(stop).toBeVisible()
  await page.locator('[data-slot="tab-item"]').first().hover()
  await page
    .locator('[data-slot="tab-item"]')
    .first()
    .getByRole('button', { name: /Close/ })
    .click()
  await expect(receipts).toHaveAttribute('data-active-test-replies', '')
})
