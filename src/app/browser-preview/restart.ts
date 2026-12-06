import { invoke } from '@tauri-apps/api/core'
import * as v from 'valibot'

import { hashNativeSource } from '@/app/document/io/source/native'

import { BROWSER_HISTORY_STORAGE_KEY, parseBrowserHistory } from './history/model'
import { previewURL } from './schema'

const storageKey = 'open-pen:browser-dock-restart-v1'
const maxRecords = 32
const safeAddressSchema = v.pipe(
  v.string(),
  v.maxLength(2048),
  v.check((address) => {
    try {
      return previewURL(address) === address && !/[?#]/.test(address)
    } catch {
      return false
    }
  })
)
const coordinateSchema = v.pipe(v.number(), v.finite())
const positionSchema = v.object({
  url: safeAddressSchema,
  offset: v.tuple([coordinateSchema, coordinateSchema])
})
const recordSchema = v.object({
  document: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)),
  position: positionSchema
})
const recordsSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.array(recordSchema),
  v.maxLength(maxRecords)
)

export type DockRestartPosition = v.InferOutput<typeof positionSchema>

function hasVisit(url: string) {
  return parseBrowserHistory(localStorage.getItem(BROWSER_HISTORY_STORAGE_KEY) ?? '[]').some(
    (entry) => entry.url === url
  )
}

function records() {
  const result = v.safeParse(recordsSchema, localStorage.getItem(storageKey) ?? '[]')
  return result.success ? result.output : []
}

function removeRecords(keep: (record: v.InferOutput<typeof recordSchema>) => boolean) {
  const retained = records().filter(keep)
  if (retained.length) localStorage.setItem(storageKey, JSON.stringify(retained))
  else localStorage.removeItem(storageKey)
}

export function forgetDockRestartVisits(url?: string) {
  removeRecords((record) => url !== undefined && record.position.url !== url)
}

export async function dockRestartDocumentKey(path: string | null) {
  if (!path) return null
  const { stat } = await import('@tauri-apps/plugin-fs')
  const info = await stat(path).catch(() => null)
  if (
    !info?.isFile ||
    !info.ino ||
    !Number.isSafeInteger(info.ino) ||
    !Number.isSafeInteger(info.dev)
  )
    return null
  if (!globalThis.crypto?.subtle) return null
  return hashNativeSource(new TextEncoder().encode(JSON.stringify([path, info.dev, info.ino])))
}

export function savedDockRestart(document: string) {
  try {
    const position = records().find((record) => record.document === document)?.position
    return position && hasVisit(position.url) ? position : undefined
  } catch (reason) {
    console.warn('[Browser preview] Could not read the restart position', reason)
    return undefined
  }
}

export function forgetDockRestart(document: string) {
  removeRecords((record) => record.document !== document)
}

export async function captureDockRestart(callNative: typeof invoke) {
  const result = v.safeParse(
    v.nullable(positionSchema),
    await callNative('browser_preview_restart_position')
  )
  return result.success ? result.output : null
}

export function saveDockRestart(document: string, position: DockRestartPosition | null) {
  if (!position || !hasVisit(position.url)) {
    forgetDockRestart(document)
    return
  }
  const retained = records().filter((record) => record.document !== document)
  localStorage.setItem(
    storageKey,
    JSON.stringify([{ document, position }, ...retained.slice(0, maxRecords - 1)])
  )
}

let activeCheckpoint: (() => Promise<void>) | undefined

export function registerDockRestartCheckpoint(checkpoint: () => Promise<void>) {
  activeCheckpoint = checkpoint
  return () => {
    if (activeCheckpoint === checkpoint) activeCheckpoint = undefined
  }
}

export async function checkpointDockRestart() {
  try {
    await activeCheckpoint?.()
  } catch (reason) {
    console.warn('[Browser preview] Could not checkpoint the current page', reason)
  }
}
