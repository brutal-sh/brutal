import { readFile } from 'node:fs/promises'

import { repoPath } from '#tests/helpers/paths'

// Mirror the native script assembled in desktop/src/network/browser/extract.rs.
const files = [
  'extract/styles.js',
  'extract/media.js',
  'extract/geometry.js',
  'extract/decorations.js',
  'extract/traversal.js',
  'extract/elements.js',
  'extract.js'
]
const sources = await Promise.all(
  files.map((name) => readFile(repoPath('desktop/src/network/browser', name), 'utf8'))
)

export const extractScript = `(() => {\n${sources.join('\n')}\nreturn extractPage\n})()`
