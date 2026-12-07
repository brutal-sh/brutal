import { isAbsolute } from 'pathe'
import * as v from 'valibot'

import { WRITABLE_DOCUMENT_NAME } from '@/app/document/io/names'

const storageKey = 'open-pencil:document-tab-session-v1'

export function isSavedDocumentPath(path: string): boolean {
  return isAbsolute(path) && !path.includes('\0') && WRITABLE_DOCUMENT_NAME.test(path)
}

const savedDocumentPathSchema = v.pipe(v.string(), v.check(isSavedDocumentPath))
const tabSessionSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({
    paths: v.array(savedDocumentPathSchema),
    activePath: v.nullable(savedDocumentPathSchema)
  })
)

export function writeDocumentTabSession(session: v.InferOutput<typeof tabSessionSchema>): void {
  try {
    if (session.paths.length) localStorage.setItem(storageKey, JSON.stringify(session))
    else localStorage.removeItem(storageKey)
  } catch (error) {
    console.warn('[Tabs] Could not checkpoint the saved document session', error)
  }
}

export function readDocumentTabSession() {
  try {
    const saved = v.safeParse(tabSessionSchema, localStorage.getItem(storageKey))
    return saved.success ? saved.output : null
  } catch {
    return null
  }
}
