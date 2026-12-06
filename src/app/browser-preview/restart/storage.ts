import type { invoke } from '@tauri-apps/api/core'
import * as v from 'valibot'

import { hashNativeSource } from '@/app/document/io/source/native'

import { BROWSER_HISTORY_STORAGE_KEY, parseBrowserHistory } from '../history/model'
import { previewURL } from '../schema'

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
const entrySchema = v.object({
  url: safeAddressSchema,
  offset: v.nullable(v.tuple([coordinateSchema, coordinateSchema]))
})
const historySchema = v.pipe(
  v.object({
    entries: v.pipe(v.array(entrySchema), v.minLength(1), v.maxLength(32)),
    index: v.pipe(v.number(), v.integer(), v.minValue(0))
  }),
  v.check(({ entries, index }) => index < entries.length)
)
const recordSchema = v.object({
  document: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)),
  history: historySchema
})
const recordsSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.array(recordSchema),
  v.maxLength(maxRecords)
)

export type DockRestartHistory = v.InferOutput<typeof historySchema>

function retainedHistory(history: DockRestartHistory): DockRestartHistory | undefined {
  const visits = new Set(
    parseBrowserHistory(localStorage.getItem(BROWSER_HISTORY_STORAGE_KEY) ?? '[]').map(
      (entry) => entry.url
    )
  )
  const current = history.entries[history.index]
  if (!current || !visits.has(current.url)) return undefined
  const back = history.entries.slice(0, history.index).filter((entry) => visits.has(entry.url))
  const forward = history.entries.slice(history.index + 1).filter((entry) => visits.has(entry.url))
  return { entries: [...back, current, ...forward], index: back.length }
}

function records() {
  const result = v.safeParse(recordsSchema, localStorage.getItem(storageKey) ?? '[]')
  return result.success ? result.output : []
}

function writeRecords(retained: v.InferOutput<typeof recordSchema>[]) {
  if (retained.length) localStorage.setItem(storageKey, JSON.stringify(retained))
  else localStorage.removeItem(storageKey)
}

export function forgetDockRestartVisits(url?: string) {
  writeRecords(
    url === undefined
      ? []
      : records().flatMap((record) => {
          const cursor = record.history.entries[record.history.index]
          if (!cursor || cursor.url === url) return []
          const history = retainedHistory(record.history)
          return history ? [{ document: record.document, history }] : []
        })
  )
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
    const history = records().find((record) => record.document === document)?.history
    return history ? retainedHistory(history) : undefined
  } catch (reason) {
    console.warn('[Browser preview] Could not read the restart position', reason)
    return undefined
  }
}

export function forgetDockRestart(document: string) {
  writeRecords(records().filter((record) => record.document !== document))
}

export async function captureDockRestart(callNative: typeof invoke) {
  const result = v.safeParse(
    v.nullable(historySchema),
    await callNative('browser_preview_restart_history')
  )
  return result.success ? result.output : null
}

export function saveDockRestart(document: string, captured: DockRestartHistory | null) {
  const history = captured ? retainedHistory(captured) : undefined
  if (!history) {
    forgetDockRestart(document)
    return
  }
  const retained = records().filter((record) => record.document !== document)
  writeRecords([{ document, history }, ...retained.slice(0, maxRecords - 1)])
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
