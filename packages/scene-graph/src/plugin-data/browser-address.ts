/** A portable HTML entry point. Resource links are resolved separately by the native view. */
export function isDocumentRelativeBrowserAddress(value: string): boolean {
  if (value.length > 4098 || value.trim() !== value) return false
  const prefix = /^(?:\.\/|(?:\.\.\/)+)/.exec(value)?.[0]
  if (!prefix) return false
  const [path] = value.slice(prefix.length).split(/[?#]/, 1)
  if (!path) return false
  try {
    const segments = path.split('/').map(decodeURIComponent)
    return (
      segments.every(
        (part) =>
          part.length > 0 &&
          !part.startsWith('.') &&
          !part.includes('/') &&
          !part.includes('\\') &&
          !part.includes('\0')
      ) && !!segments.at(-1)?.toLowerCase().endsWith('.html')
    )
  } catch {
    return false
  }
}
