import { invoke } from '@tauri-apps/api/core'

interface SourceChangeRequest {
  session: string
  token: string
  sourceURL: string
  path: string
  before: string
  after: string
}

export interface WorktreeSourceChange {
  path: string
  branch: string
  occurrences: SourceOccurrence[]
}

interface SourceOccurrence {
  line: number
  column: number
  before: string
  after: string
}

export async function chooseWorktreeSource(root: string) {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const path = await open({ defaultPath: root, multiple: false, directory: false })
  return typeof path === 'string' ? path : null
}

export function reviewWorktreeSource(input: SourceChangeRequest) {
  return invoke<WorktreeSourceChange>('review_worktree_source_change', { input })
}

export async function finishWorktreeSource(
  session: string,
  token: string,
  approve: boolean,
  occurrence?: number
): Promise<void> {
  await invoke('finish_worktree_source_change', { session, token, approve, occurrence })
}
