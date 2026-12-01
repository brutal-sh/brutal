import { invoke } from '@tauri-apps/api/core'

export interface WorktreeBranches {
  root: string
  current: string | null
  head: string
  branches: { name: string; checkedOutElsewhere: boolean }[]
}

export function readWorktreeBranches(worktreeRoot: string) {
  return invoke<WorktreeBranches>('worktree_local_branches', { worktreeRoot })
}

export async function changeWorktreeBranch(
  worktreeRoot: string,
  snapshot: WorktreeBranches,
  branch: string,
  create: boolean
): Promise<void> {
  await invoke('worktree_change_branch', {
    input: {
      worktreeRoot,
      expectedRoot: snapshot.root,
      expectedBranch: snapshot.current,
      expectedHead: snapshot.head,
      branch,
      create
    }
  })
}
