import { previewURL } from '@/app/browser-preview/schema'
import { IS_TAURI } from '@/constants'

export interface WorktreePreviewAttachment {
  root: string
  url: string
  script?: string
}

export function worktreePreviewScript(input: string): string | null {
  const script = input.trim()
  return /^[\w:.][\w:.-]{0,79}$/.test(script) ? script : null
}

export function worktreePreviewURL(input: string): string | null {
  const value = input.trim()
  if (!/^https?:\/\//i.test(value)) return null
  try {
    const url = new URL(previewURL(value))
    return url.hostname === '127.0.0.1' && url.port && url.port !== '0' ? url.href : null
  } catch {
    return null
  }
}

export async function chooseWorktreeFolder(): Promise<string | null> {
  if (!IS_TAURI) return null
  const { open } = await import('@tauri-apps/plugin-dialog')
  const directory = await open({ directory: true, multiple: false })
  return typeof directory === 'string' ? directory : null
}
