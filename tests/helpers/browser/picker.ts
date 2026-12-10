import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import type { Page } from '@playwright/test'

import {
  validateBrowserPicker,
  type BrowserPickerAction
} from '@/app/browser-preview/picker/schema'

import { repoPath } from '#tests/helpers/paths'

const script = await readFile(repoPath('desktop/src/network/browser/picker.js'), 'utf8')
const layoutScript = await readFile(
  repoPath('desktop/src/network/browser/picker-layout.js'),
  'utf8'
)
const fixture =
  '<!doctype html><style>body{margin:0}section{padding:20px}p,a{display:block;width:200px;height:50px;margin:0}</style><section id="parent"><p id="first" class="message">Selected paragraph</p><a id="second" href="#navigated">Other element</a><input type="password" value="excluded-password"></section>'

export async function installPicker({ page }: { page: Page }) {
  await page.route('**/picker-fixture', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixture })
  )
  await page.goto('/picker-fixture')
  await page.addScriptTag({ content: `${script}\n${layoutScript}` })
}

export function control(
  page: Page,
  action: BrowserPickerAction | 'suspend' | 'resume',
  index?: number,
  dragToken?: string
) {
  const requestId = randomUUID()
  return page
    .evaluate<unknown>(
      `controlPicker(${JSON.stringify({ action, requestId, index, dragToken, keyboardExit: !dragToken })}, pickerLayoutGaps)`
    )
    .then((result) => validateBrowserPicker(result, requestId, page.url()))
}
