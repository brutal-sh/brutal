import { isEqual } from 'es-toolkit/predicate'
import { shallowReactive, watch } from 'vue'

import type { Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import {
  fragmentShaderOf,
  fragmentShaderPreset,
  readShaderPaints,
  MAX_FRAGMENT_ERROR_LENGTH,
  withShaderPaints,
  type FragmentShader
} from '@open-pencil/scene-graph/shaders'

import { documentAssetReader, documentSourceFilePath } from '@/app/document/io/assets'
import { watchTauriFile } from '@/app/document/io/watch/targets'
import { loadFragmentSource, validateFragmentSource } from '@/app/document/shaders/source'

import {
  ShaderTextureReadError,
  stageShaderSourceTextures,
  type StagedShaderSource
} from './textures'

interface SourceWatch {
  controller: AbortController
  stop?: () => void
  source?: string
  request?: AbortController
  paintError?: string
}

interface SourceWatcherOptions {
  getDocumentPath: () => string | null
  adoptChanges: <T>(apply: () => T) => T
  watchSource: (path: string, changed: () => void) => Promise<() => void>
  resolveSource: (
    url: string,
    documentPath: string | null,
    chosen: boolean
  ) => Promise<string | null>
  loadSource: typeof loadFragmentSource
  readAssets: typeof documentAssetReader
  validateSource: (shader: FragmentShader) => Promise<void>
}

function activeShaderPaints(node: SceneNode) {
  return readShaderPaints(node).filter((shader) =>
    [...node.fills, ...node.strokes].some(
      (paint) => paint.type === 'IMAGE' && paint.imageHash === shader.image
    )
  )
}

/** Keep external GLSL changes out of edit history, including when Undo restores an older preset. */
export function createShaderSourceWatcher(
  editor: Editor,
  options: Pick<SourceWatcherOptions, 'getDocumentPath' | 'adoptChanges'> &
    Partial<Omit<SourceWatcherOptions, 'getDocumentPath' | 'adoptChanges'>>
) {
  const ports: SourceWatcherOptions = {
    watchSource: (path, changed) => watchTauriFile(path, () => 0, changed),
    resolveSource: documentSourceFilePath,
    loadSource: loadFragmentSource,
    readAssets: documentAssetReader,
    validateSource: validateFragmentSource,
    ...options
  }
  const sources = new Map<string, SourceWatch>()
  const errors = shallowReactive(new Map<string, string>())
  const sourceOrder = shallowReactive(new Set<string>())
  const chosen = new Map<string, string | undefined>()
  let disposed = false
  let scheduled = false
  const keyFor = (url: string) => JSON.stringify([ports.getDocumentPath(), url])
  const isActive = (key: string, url: string, entry: SourceWatch) =>
    !disposed &&
    !entry.controller.signal.aborted &&
    sources.get(key) === entry &&
    keyFor(url) === key

  function apply(url: string, error?: string, staged?: StagedShaderSource) {
    ports.adoptChanges(() => {
      for (const [hash, bytes] of staged?.images ?? []) editor.graph.images.set(hash, bytes)
      for (const node of editor.graph.getAllNodes()) {
        const shaders = activeShaderPaints(node).flatMap((paint) => {
          const shader = fragmentShaderOf(paint.preset)
          if (shader?.url !== url) return []
          const source = staged?.source ?? shader.source
          const textureImages = staged
            ? staged.textures.get(JSON.stringify(shader.uniforms))
            : shader.textureImages
          if (
            source === shader.source &&
            error === shader.error &&
            isEqual(textureImages, shader.textureImages)
          )
            return []
          return [
            { ...paint, preset: fragmentShaderPreset({ ...shader, source, error, textureImages }) }
          ]
        })
        if (shaders.length)
          editor.graph.updateNode(node.id, {
            pluginData: withShaderPaints(node, [...node.fills, ...node.strokes], shaders)
          })
      }
    })
  }

  async function reload(key: string, url: string, entry: SourceWatch, cached?: string) {
    if (!isActive(key, url, entry)) return
    if (cached === undefined) entry.request?.abort()
    const request = new AbortController()
    if (cached === undefined) entry.request = request
    const activeRequest = entry.request
    const isCurrent = () =>
      isActive(key, url, entry) &&
      !request.signal.aborted &&
      entry.request === activeRequest &&
      (cached === undefined || entry.source === cached)
    const graph = editor.graph
    const bindings = () =>
      [...editor.graph.getAllNodes()].flatMap((node) =>
        activeShaderPaints(node).flatMap((paint) => {
          const fragment = fragmentShaderOf(paint.preset)
          return fragment?.url === url ? [{ nodeId: node.id, image: paint.image, fragment }] : []
        })
      )
    const candidates = bindings()
    const canApply = () => {
      if (!isCurrent()) return false
      if (graph === editor.graph && isEqual(candidates, bindings())) return true
      void reload(key, url, entry, cached)
      return false
    }
    try {
      const shader =
        cached === undefined
          ? await ports.loadSource(url, ports.getDocumentPath(), request.signal)
          : { url, source: cached, uniforms: {} }
      // Required sampler inputs can come from the paint instead of the GLSL declaration.
      const variants = new Map(
        candidates.map(({ fragment }) => [JSON.stringify(fragment.uniforms), fragment])
      )
      for (const { uniforms } of variants.values())
        await ports.validateSource({ ...shader, uniforms })
      const staged = await stageShaderSourceTextures(
        graph,
        shader.source,
        variants,
        ports.readAssets(ports.getDocumentPath() ?? undefined),
        request.signal
      )
      if (!canApply()) return
      entry.source = shader.source
      if (cached === undefined) {
        errors.delete(url)
        entry.paintError = undefined
      }
      apply(url, entry.paintError, staged)
    } catch (failure) {
      // Partial writes and compile failures keep the last valid source; the next write retries.
      if (canApply()) {
        const message =
          (failure instanceof Error ? failure.message : String(failure)).slice(
            0,
            MAX_FRAGMENT_ERROR_LENGTH
          ) || 'Shader source could not be loaded.'
        errors.set(url, message)
        // A missing texture must leave the last valid preset rendering on the canvas.
        entry.paintError = failure instanceof ShaderTextureReadError ? undefined : message
        apply(url, entry.paintError)
      }
    }
  }

  async function start(key: string, url: string, entry: SourceWatch) {
    try {
      const path = await ports.resolveSource(url, ports.getDocumentPath(), chosen.has(url))
      if (!path || entry.controller.signal.aborted || keyFor(url) !== key) return
      const stop = await ports.watchSource(path, () => void reload(key, url, entry))
      if (!isActive(key, url, entry)) stop()
      else {
        entry.stop = stop
        // Close the read-before-watch race and refresh a saved source snapshot on opening.
        void reload(key, url, entry)
      }
    } catch (failure) {
      // An unavailable file stays editable/reloadable through its source picker.
      if (!entry.controller.signal.aborted && sources.get(key) === entry && !disposed)
        console.warn('Could not watch shader source', failure)
    }
  }

  function sync() {
    if (disposed) return
    const urls = new Set(
      [...editor.graph.getAllNodes()].flatMap((node) =>
        activeShaderPaints(node).flatMap((paint) => {
          const shader = fragmentShaderOf(paint.preset)
          return shader?.url ? [shader.url] : []
        })
      )
    )
    const active = new Set([...urls].map(keyFor))
    for (const url of sourceOrder) if (!urls.has(url)) sourceOrder.delete(url)
    for (const url of urls) sourceOrder.add(url)
    for (const url of errors.keys()) if (!urls.has(url)) errors.delete(url)
    for (const [key, entry] of sources) {
      if (active.has(key)) continue
      entry.controller.abort()
      entry.request?.abort()
      entry.stop?.()
      sources.delete(key)
    }
    for (const url of urls) {
      const key = keyFor(url)
      const entry = sources.get(key)
      if (entry) {
        const failure = entry.paintError
        if (failure) apply(url, failure)
        if (
          entry.source !== undefined &&
          [...editor.graph.getAllNodes()].some((node) =>
            activeShaderPaints(node).some((paint) => {
              const shader = fragmentShaderOf(paint.preset)
              return (
                shader?.url === url && (shader.source !== entry.source || shader.error !== failure)
              )
            })
          )
        )
          void reload(key, url, entry, entry.source)
      } else {
        const next = {
          controller: new AbortController(),
          source: chosen.get(url),
          paintError: errors.get(url)
        }
        sources.set(key, next)
        void start(key, url, next)
        if (next.source !== undefined) schedule()
      }
    }
  }
  function schedule() {
    if (scheduled || disposed) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      sync()
    })
  }
  const subscriptions = [
    editor.onEditorEvent('node:created', schedule),
    editor.onEditorEvent('node:deleted', schedule),
    editor.onEditorEvent('node:updated', (_id, changes) => {
      if ('pluginData' in changes || 'fills' in changes || 'strokes' in changes) schedule()
    }),
    editor.onEditorEvent('graph:replaced', () => {
      stop()
      chosen.clear()
      schedule()
    }),
    watch(ports.getDocumentPath, schedule)
  ]
  function stop() {
    for (const entry of sources.values()) {
      entry.controller.abort()
      entry.request?.abort()
      entry.stop?.()
    }
    sources.clear()
    errors.clear()
    sourceOrder.clear()
  }
  schedule()
  return {
    shaderSourceErrors: errors,
    shaderSourceOrder: sourceOrder,
    watchShaderSource: (shader: FragmentShader) => {
      const { url } = shader
      const key = keyFor(url)
      const entry = sources.get(key)
      const source = shader.error ? (entry?.source ?? chosen.get(url)) : shader.source
      chosen.set(url, source)
      if (shader.error) errors.set(url, shader.error)
      else errors.delete(url)
      if (shader.error) apply(url, shader.error)
      if (entry && !entry.stop) {
        entry.controller.abort()
        entry.request?.abort()
        sources.delete(key)
      } else if (entry) {
        entry.request?.abort()
        entry.request = undefined
        entry.source = source
        entry.paintError = shader.error
      }
      schedule()
    },
    dispose() {
      disposed = true
      for (const unsubscribe of subscriptions) unsubscribe()
      stop()
    }
  }
}
