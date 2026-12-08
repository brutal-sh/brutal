import { isAbsolute } from 'pathe'

import { IS_TAURI } from '@open-pencil/core/constants'

import { getTabsSnapshot, switchTab } from '@/app/tabs'

import { chatDocumentId } from './document'

const FILE_ID_PREFIX = 'file:'

function localPath(identity: string): string | undefined {
  if (!IS_TAURI || !identity.startsWith(FILE_ID_PREFIX)) return undefined
  const path = identity.slice(FILE_ID_PREFIX.length)
  return isAbsolute(path) ? path : undefined
}

export function findChatDocumentTab(identity: string) {
  return getTabsSnapshot().find(
    (tab) => tab.kind === 'document' && chatDocumentId(tab.store) === identity
  )
}

export function canOpenChatOrigin(identity: string): boolean {
  return Boolean(findChatDocumentTab(identity) || localPath(identity))
}

export async function openChatOrigin(identity: string, isCurrent: () => boolean): Promise<boolean> {
  const tab = findChatDocumentTab(identity)
  if (tab) return isCurrent() && switchTab(tab.id)

  const path = localPath(identity)
  if (!path) return false
  const { openFileFromPath } = await import('@/app/shell/menu/files')
  if (!isCurrent()) return false
  await openFileFromPath(path, { confirmAfterRead: isCurrent })
  return findChatDocumentTab(identity) !== undefined
}
