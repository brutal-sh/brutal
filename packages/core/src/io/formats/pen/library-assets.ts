import { dirname, join } from 'pathe'

import {
  isDataURL,
  isDocumentAssetPath,
  mapPenImagePaths,
  penLibraryError,
  type PenDocument
} from '@open-pencil/pen'
import { imageHeader } from '@open-pencil/scene-graph/images'
import { parseDocumentFontDeclarations } from '@open-pencil/scene-graph/plugin-data'

import type { ReadDocumentInput } from '#core/io/types'
import { readDocumentFontFile } from '#core/text/font/document'

export interface LibraryFile {
  url: string
  source: string
}

function assetPath(alias: string, base: string, asset: string): string {
  let decoded: string
  try {
    decoded = decodeURIComponent(asset)
  } catch {
    throw penLibraryError(alias, `Invalid library asset path "${asset}".`)
  }
  if (
    !decoded ||
    decoded.startsWith('/') ||
    /[:\\]/.test(decoded) ||
    Array.from(decoded).some(
      (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127
    )
  )
    throw penLibraryError(alias, `Library asset "${asset}" must name a file in the project.`)
  const path = join(base, decoded)
  if (path === '.' || !isDocumentAssetPath(path))
    throw penLibraryError(alias, `Library asset "${asset}" must stay in the project folder.`)
  return path
}

/** Pen image paths belong to the file declaring the paint, including a linked library. */
export function resolveLibraryAssets(alias: string, libraryPath: string, source: PenDocument) {
  const images = new Map<string, LibraryFile>()
  const fonts = new Map<string, LibraryFile>()
  const base = dirname(libraryPath)
  const design = mapPenImagePaths(source, (url) => {
    if (isDataURL(url)) return url
    const sourcePath = assetPath(alias, base, url)
    images.set(url, { url, source: sourcePath })
    return sourcePath.split('/').map(encodeURIComponent).join('/')
  })
  const declarations = parseDocumentFontDeclarations(source.fonts)
  if (declarations.success) {
    design.fonts = declarations.output.map((font) => {
      const path = assetPath(alias, base, font.url)
      fonts.set(font.url, { url: font.url, source: path })
      return { ...font, url: path.split('/').map(encodeURIComponent).join('/') }
    })
  }
  return { design, images: [...images.values()], fonts: [...fonts.values()] }
}

export async function recoverLibraryImages(
  images: readonly LibraryFile[],
  read: NonNullable<ReadDocumentInput['readAsset']>
) {
  return Promise.all(
    images.map(async (image) => {
      const data = await Promise.resolve()
        .then(() => read(image.source))
        .catch(() => null)
      const header = data && imageHeader(data)
      return {
        ...image,
        bytes: header ? data : undefined,
        extension: header?.type.slice('image/'.length)
      }
    })
  )
}

export async function recoverLibraryFonts(
  fonts: readonly LibraryFile[],
  read: NonNullable<ReadDocumentInput['readAsset']>
) {
  return Promise.all(
    fonts.map(async (font) => {
      const file = await readDocumentFontFile(
        read,
        font.source.split('/').map(encodeURIComponent).join('/')
      )
      return { ...font, bytes: file?.bytes, extension: file?.extension }
    })
  )
}
