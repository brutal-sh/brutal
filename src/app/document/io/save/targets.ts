import { useLocalStorage } from '@vueuse/core'
import { basename, dirname, extname, isAbsolute, join } from 'pathe'

import { pickBrowserSaveFile } from '@/app/document/io/capability'
import { DEFAULT_DOCUMENT_EXTENSION } from '@/app/document/io/names'
import { notificationMessages } from '@/app/i18n/notifications'

const saveTypes = [
  { extension: DEFAULT_DOCUMENT_EXTENSION, name: 'Brutal document', mime: 'application/json' },
  { extension: '.pen', name: 'Pencil document', mime: 'application/json' },
  { extension: '.fig', name: 'Figma file', mime: 'application/octet-stream' }
]

const lastNativeDocumentSaveDirectory = useLocalStorage('brutal:last-document-save-directory', '', {
  writeDefaults: false
})

export function rememberNativeDocumentSavePath(path: string): void {
  lastNativeDocumentSaveDirectory.value = dirname(path)
}

function orderedSaveTypes(suggestedName: string) {
  const extension = extname(suggestedName).toLowerCase()
  const preferred = saveTypes.find((type) => type.extension === extension) ?? saveTypes[0]
  return [preferred, ...saveTypes.filter((type) => type !== preferred)]
}

export async function chooseTauriDocumentSavePath(
  suggestedName = `Untitled${DEFAULT_DOCUMENT_EXTENSION}`,
  sourcePath: string | null = null
) {
  const { save } = await import('@tauri-apps/plugin-dialog')
  const { documentDir } = await import('@tauri-apps/api/path')
  const preferredDirectory =
    sourcePath && isAbsolute(sourcePath)
      ? dirname(sourcePath)
      : lastNativeDocumentSaveDirectory.value
  const directory = isAbsolute(preferredDirectory) ? preferredDirectory : await documentDir()
  const types = orderedSaveTypes(suggestedName)
  return save({
    title: notificationMessages.get().nativeSaveTitle({ extension: types[0].extension }),
    defaultPath: join(directory, basename(suggestedName)),
    filters: types.map(({ name, extension }) => ({ name, extensions: [extension.slice(1)] }))
  })
}

/** Null means no picker; cancellation rejects with AbortError so it never opens a second prompt. */
export function chooseBrowserDocumentSaveHandle(
  suggestedName = `Untitled${DEFAULT_DOCUMENT_EXTENSION}`
) {
  const types = orderedSaveTypes(suggestedName).map(({ name, mime, extension }) => ({
    description: name,
    accept: { [mime]: [extension] }
  }))
  return pickBrowserSaveFile({ suggestedName, types })
}
