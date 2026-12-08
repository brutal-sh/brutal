import type { FileHandle, FileInfo } from '@tauri-apps/plugin-fs'

type BoundedFileReader = Pick<FileHandle, 'read'> & { stat(): Promise<Pick<FileInfo, 'size'>> }

const NATIVE_FILE_READ_CHUNK = 256 * 1024

/** Bound both allocation and actual bytes read, even when a file grows after stat. */
export async function readBoundedFileHandle(file: BoundedFileReader, maxBytes: number) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new Error('Invalid file size limit.')
  const { size } = await file.stat()
  if (size > maxBytes) throw new Error('File exceeds its size limit.')
  // The filesystem plugin sends the full requested buffer over IPC, even at EOF.
  let bytes = new Uint8Array(size + 1)
  let offset = 0
  while (offset <= maxBytes) {
    if (offset === bytes.length) {
      const grown = new Uint8Array(Math.min(maxBytes + 1, bytes.length * 2))
      grown.set(bytes)
      bytes = grown
    }
    const count = await file.read(bytes.subarray(offset, offset + NATIVE_FILE_READ_CHUNK))
    if (!count) break
    offset += count
  }
  if (offset > maxBytes) throw new Error('File exceeds its size limit.')
  return bytes.slice(0, offset)
}

export async function readBoundedFile(path: string, maxBytes: number) {
  const { open } = await import('@tauri-apps/plugin-fs')
  const file = await open(path, { read: true })
  try {
    return await readBoundedFileHandle(file, maxBytes)
  } finally {
    await file.close()
  }
}
