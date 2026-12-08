import { readFile } from 'node:fs/promises'

import { expect, test, type Page } from '@playwright/test'
import * as v from 'valibot'

import { CanvasHelper } from '#tests/helpers/canvas'
import { routeModelCatalog } from '#tests/helpers/chat/catalog'
import { ChatHarness } from '#tests/helpers/chat/harness'
import { testPath } from '#tests/helpers/paths'

const requestSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({
    stream: v.optional(v.boolean()),
    messages: v.array(v.object({ role: v.string(), content: v.unknown() }))
  })
)

const filesSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.array(v.object({ name: v.string(), mediaType: v.string(), text: v.string() }))
)

async function interceptProvider(page: Page) {
  const received: v.InferOutput<typeof requestSchema>[] = []
  await page.route('https://openrouter.ai/api/v1/chat/completions', async (route) => {
    const parsed = v.safeParse(requestSchema, route.request().postData())
    if (!parsed.success) throw new Error('Invalid serialized provider request')
    received.push(parsed.output)
    if (!parsed.output.stream) {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'local-vision',
          object: 'chat.completion',
          created: 0,
          model: 'test/model',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'Local image received.' },
              finish_reason: 'stop'
            }
          ]
        })
      })
      return
    }
    const chunk = (delta: object, finish: string | null) =>
      `data: ${JSON.stringify({
        id: 'local-file-context',
        object: 'chat.completion.chunk',
        created: 0,
        model: 'test/model',
        choices: [{ index: 0, delta, finish_reason: finish }]
      })}\n\n`
    await route.fulfill({
      contentType: 'text/event-stream',
      body:
        chunk({ role: 'assistant', content: 'Local context received.' }, null) +
        chunk({}, 'stop') +
        'data: [DONE]\n\n'
    })
  })
  return received
}

test('mixed attachments send text files only to Design and image bytes to Vision', async ({
  page
}, info) => {
  await routeModelCatalog(page)
  const received = await interceptProvider(page)
  const chat = new ChatHarness(page)
  await chat.open()
  await new CanvasHelper(page).waitForInit()
  await chat.configureOpenRouter('sk-or-synthetic-local-only')
  const fixture = {
    name: 'owned-source.ts',
    type: 'text/typescript',
    text: 'export const label = "Meadow 🟢";\r\n'
  }
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Add image or file', exact: true }).click()
  await (
    await chooser
  ).setFiles([
    { name: fixture.name, mimeType: fixture.type, buffer: Buffer.from(fixture.text) },
    {
      name: 'swatch.png',
      mimeType: 'image/png',
      buffer: await readFile(testPath('fixtures/pen-oracles/quad.png'))
    }
  ])
  await expect(page.getByText(fixture.name, { exact: true })).toBeVisible()
  const prompt = 'Inspect the attachments without changing the canvas'
  await chat.submit(prompt)
  await expect(chat.assistantMessage()).toContainText('Local context received.')
  expect(received).toHaveLength(2)
  const vision = received.find((entry) => !entry.stream)
  const visionContent = JSON.stringify(
    vision?.messages.findLast((entry) => entry.role === 'user')?.content
  )
  expect(visionContent).toContain(prompt)
  expect(visionContent).toContain('data:image/png;base64,')
  expect(visionContent).not.toContain(fixture.name)
  expect(visionContent).not.toContain('Meadow')
  const design = received.find((entry) => entry.stream)
  const request = design?.messages.findLast((entry) => entry.role === 'user')
  const content = v.safeParse(
    v.union([v.string(), v.array(v.object({ type: v.literal('text'), text: v.string() }))]),
    request?.content
  )
  if (!content.success) throw new Error('Missing user text at provider boundary')
  const text =
    typeof content.output === 'string'
      ? content.output
      : content.output.map((part) => part.text).join('')
  const files = v.safeParse(
    filesSchema,
    text.split('\n').find((line) => line.startsWith('[{'))
  )
  if (!files.success) throw new Error('Missing attached source at provider boundary')
  expect(files.output).toEqual([
    { name: fixture.name, mediaType: fixture.type, text: fixture.text }
  ])
  expect(text).toContain('Local image received.')
  await info.attach('serialized-design-request', {
    body: JSON.stringify(design, null, 2),
    contentType: 'application/json'
  })
})
