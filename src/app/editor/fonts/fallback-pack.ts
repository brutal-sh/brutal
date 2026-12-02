import { readCacheBytes, readCacheModifiedAt, writeCacheBytes } from '@/app/cache'
import { FONT_CACHE_DIR, hashFontBytes } from '@/app/editor/fonts/cache'
import type { DownloadedFontCacheSummary } from '@/app/editor/fonts/cache'
import { createTauriFetch } from '@/app/tauri/http'

// Unmodified full fonts from Google Fonts (SIL Open Font License). Pin an immutable
// revision so a stylesheet change or an incomplete set of web subsets cannot pass verification.
const sourceRevision = '83c62e30d87daa70216dab6b984d00d20d96d585'
const sourceRoot = `https://raw.githubusercontent.com/google/fonts/${sourceRevision}/ofl`

const packFiles = [
  {
    family: 'Noto Sans SC',
    directory: 'notosanssc',
    file: 'NotoSansSC[wght].ttf',
    byteLength: 17_772_300,
    hash: 'a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da',
    pack: 'cjk'
  },
  {
    family: 'Noto Sans TC',
    directory: 'notosanstc',
    file: 'NotoSansTC[wght].ttf',
    byteLength: 11_941_968,
    hash: '864727d210d54f2537bbe23b3a839436c3992af72de9322af5270897246bd44f',
    pack: 'cjk'
  },
  {
    family: 'Noto Sans JP',
    directory: 'notosansjp',
    file: 'NotoSansJP[wght].ttf',
    byteLength: 9_589_900,
    hash: 'c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f',
    pack: 'cjk'
  },
  {
    family: 'Noto Sans KR',
    directory: 'notosanskr',
    file: 'NotoSansKR[wght].ttf',
    byteLength: 10_414_588,
    hash: '194018e6b2b293a7964f037b25c0249ce1418bc9ab3c971060a03aa57861e252',
    pack: 'cjk'
  },
  {
    family: 'Noto Sans Arabic',
    directory: 'notosansarabic',
    file: 'NotoSansArabic[wdth,wght].ttf',
    byteLength: 844_676,
    hash: '63111b5b2e074dd48cc67692e0a2726d86ee94c1c37fe8598257b7b4e87e869e',
    pack: 'arabic'
  }
] as const

type PackFile = (typeof packFiles)[number]
export type FallbackPack = PackFile['pack']
export interface FallbackPackStatus extends DownloadedFontCacheSummary {
  missing: FallbackPack[]
}

const packFetch = createTauriFetch({
  timeoutMs: 90_000,
  maxResponseBytes: Math.max(...packFiles.map((file) => file.byteLength))
})

const loading = new Map<string, Promise<ArrayBuffer | null>>()
const loaded = new Map<string, ArrayBuffer>()
// A failed lookup is cheap to repeat until the next attempted installation.
const unavailable = new Set<string>()

function cacheKey(file: PackFile) {
  return `${FONT_CACHE_DIR}/packs/${file.directory}.ttf`
}

async function matches(file: PackFile, data: ArrayBuffer): Promise<boolean> {
  return data.byteLength === file.byteLength && (await hashFontBytes(data)) === file.hash
}

async function readPackFile(file: PackFile): Promise<ArrayBuffer | null> {
  const data = await readCacheBytes(cacheKey(file))
  return data && (await matches(file, data)) ? data : null
}

export async function loadDownloadedFallbackFont(family: string): Promise<ArrayBuffer | null> {
  const file = packFiles.find((candidate) => candidate.family === family)
  if (!file || unavailable.has(family)) return null
  const bytes = loaded.get(family)
  if (bytes) return bytes
  const pending = loading.get(family) ?? readPackFile(file)
  loading.set(family, pending)
  try {
    const data = await pending
    if (loading.get(family) === pending) {
      if (data) loaded.set(family, data)
      else unavailable.add(family)
    }
    return data
  } finally {
    if (loading.get(family) === pending) loading.delete(family)
  }
}

export function resetDownloadedFallbackFonts(): void {
  loading.clear()
  loaded.clear()
  unavailable.clear()
}

export async function readFallbackPackStatus(): Promise<FallbackPackStatus> {
  const missing = new Set<FallbackPack>()
  let count = 0
  let byteLength = 0
  let updatedAt: number | null = null
  for (const file of packFiles) {
    if (await readPackFile(file)) {
      count++
      byteLength += file.byteLength
      const modifiedAt = await readCacheModifiedAt(cacheKey(file))
      if (modifiedAt !== null && (updatedAt === null || modifiedAt > updatedAt)) {
        updatedAt = modifiedAt
      }
    } else {
      missing.add(file.pack)
    }
  }
  return { count, byteLength, updatedAt, missing: [...missing] }
}

export async function downloadFallbackPacks(): Promise<void> {
  for (const file of packFiles) {
    if (await readPackFile(file)) continue
    try {
      const url = `${sourceRoot}/${file.directory}/${encodeURIComponent(file.file)}`
      const response = await packFetch(url)
      if (!response.ok) {
        await response.body?.cancel()
        throw new Error(`HTTP ${response.status}`)
      }
      const data = await response.arrayBuffer()
      if (!(await matches(file, data))) throw new Error('Font integrity mismatch')
      await writeCacheBytes(cacheKey(file), data)
      // A lookup begun before the write must not cache a miss for this installed file.
      loading.delete(file.family)
      unavailable.delete(file.family)
    } catch (error) {
      // A failed download for one region should not prevent the other files from installing.
      console.warn(`Failed to install fallback font "${file.family}":`, error)
    }
  }
}
