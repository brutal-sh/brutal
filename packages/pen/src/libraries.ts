import {
  OPEN_PENCIL_PLUGIN_DATA,
  parseDocumentFontDeclarations,
  withPluginData,
  type DocumentFontDeclaration
} from '@open-pencil/scene-graph/plugin-data'

import { penAssets } from './assets'
import { assertPenCompatible, PenImportError } from './compatibility'
import { pointerKey } from './compatibility/diagnostics'
import { PEN_FONT_SCOPE } from './library-font-scope'
import {
  qualifyLibraryProperties,
  qualifyLibraryVariables,
  type PenLibraryVariables
} from './library-variables'
import { createSceneNode, type Build } from './nodes'
import type { PenDocument, PenNode, PenOverride } from './schema'
import {
  knownPenVariables,
  renderablePenChildren,
  unavailablePenContent,
  type UnavailablePenContent
} from './unavailable-library'

export function penLibraryError(alias: string, message: string): PenImportError {
  return new PenImportError([
    { code: 'unsupported-import', path: `/imports/${pointerKey(alias)}`, message }
  ])
}

function visit(node: PenOverride, fn: (node: PenOverride) => void): void {
  fn(node)
  for (const child of node.children ?? []) visit(child, fn)
  for (const override of Object.values(node.descendants ?? {})) visit(override, fn)
}

/** Give every source layer the qualified ID used in the consumer's refs and overrides. */
function qualify<T extends PenOverride>(alias: string, node: T, id: (source: string) => string): T {
  return {
    ...qualifyLibraryProperties(alias, node),
    [PEN_FONT_SCOPE]: alias,
    ...(node.id !== undefined && { id: id(node.id) }),
    ...(node.ref !== undefined && { ref: id(node.ref) }),
    ...(Array.isArray(node.slot) && { slot: node.slot.map(id) }),
    ...(node.children && { children: node.children.map((child) => qualify(alias, child, id)) }),
    ...(node.descendants && {
      descendants: Object.fromEntries(
        Object.entries(node.descendants).map(([path, override]) => [
          path.split('/').map(id).join('/'),
          qualify(alias, override, id)
        ])
      )
    })
  }
}

function validUnqualifiedId(id: string): boolean {
  return id.length > 0 && !/[:/\\]/.test(id) && !id.includes('\0')
}

function qualifyComponents(alias: string, source: string, library: PenDocument): PenNode[] {
  const definitions: PenNode[] = []
  const problem = (message: string) => penLibraryError(alias, `"${source}": ${message}`)
  if (Object.keys(library.imports ?? {}).length)
    throw problem('Nested library imports are not supported.')
  const assets = penAssets(library)
  if (assets.shaders.length) throw problem('Linked library shader files are not supported.')
  try {
    assertPenCompatible(library)
  } catch (error) {
    if (!(error instanceof PenImportError)) throw error
    throw problem(
      error.diagnostics
        .map((issue) => issue.message)
        .slice(0, 3)
        .join(' ')
    )
  }
  const qualifyId = (id: string) => {
    if (!validUnqualifiedId(id)) throw problem('A source layer has an invalid ID.')
    return `${alias}:${id}`
  }
  function collect(node: PenNode): void {
    if (node.type === 'frame' && node.reusable === true) {
      definitions.push(qualify(alias, node, qualifyId))
      return
    }
    for (const child of node.children ?? []) collect(child)
  }
  for (const child of library.children) collect(child)
  return definitions
}

export interface PenLinkedLibraries {
  fonts: Record<string, DocumentFontDeclaration[]>
  definitions: PenNode[]
  variableSources: PenLibraryVariables[]
  unavailable: ReadonlyMap<string, string>
  unavailableContent?: UnavailablePenContent
}

/** Combine the scopes for validation and asset discovery without flattening their scene collections. */
export function withPenLibraries(design: PenDocument, linked: PenLinkedLibraries): PenDocument {
  return {
    ...design,
    imports: undefined,
    children: [
      ...renderablePenChildren(design.children, linked.unavailableContent),
      ...linked.definitions
    ],
    themes: Object.fromEntries([
      ...Object.entries(design.themes ?? {}),
      ...linked.variableSources.flatMap((source) => Object.entries(source.themes ?? {}))
    ]),
    variables: Object.fromEntries([
      ...Object.entries(knownPenVariables(design, linked.unavailableContent) ?? {}),
      ...linked.variableSources.flatMap((source) => Object.entries(source.variables ?? {}))
    ])
  }
}

/** Prepare externally owned definitions while keeping the source document and manifest intact. */
export function linkPenLibraries(
  document: PenDocument,
  libraries: ReadonlyMap<string, PenDocument>,
  preserveMissing = false
): PenLinkedLibraries {
  const definitions: PenNode[] = []
  const variableSources: PenLibraryVariables[] = []
  const fontSources = new Map<string, DocumentFontDeclaration[]>()
  const sources = new Set<string>()
  const owners = new Set<string>()
  const unavailable = new Map<string, string>()
  const ids = new Set<string>()
  for (const root of document.children) {
    visit(root, (node) => {
      if (node.id) ids.add(node.id)
    })
  }
  for (const [alias, source] of Object.entries(document.imports ?? {})) {
    if (!validUnqualifiedId(alias))
      throw penLibraryError(alias, 'The library alias cannot qualify source IDs.')
    const library = libraries.get(alias)
    if (!library) {
      if (!preserveMissing)
        throw penLibraryError(alias, `Could not read the linked library "${source}".`)
      unavailable.set(alias, source)
      continue
    }
    definitions.push(...qualifyComponents(alias, source, library))
    const fonts = parseDocumentFontDeclarations(library.fonts)
    if (fonts.success && fonts.output.length) fontSources.set(alias, fonts.output)
    const tokens = qualifyLibraryVariables(alias, library)
    assertNoScopeCollision(document, tokens)
    if (Object.keys(tokens.themes ?? {}).length || Object.keys(tokens.variables ?? {}).length)
      variableSources.push(tokens)
    owners.add(alias)
  }
  for (const root of definitions) {
    const alias = root.id.split(':', 1)[0]
    visit(root, (node) => {
      if (node.type === 'script')
        throw penLibraryError(alias, 'Linked library scripts are not supported.')
      if (!node.id) return
      if (ids.has(node.id))
        throw penLibraryError(alias, `Source ID "${node.id}" collides with another layer.`)
      ids.add(node.id)
      if (node.reusable === true && node.type === 'frame') sources.add(node.id)
    })
  }
  for (const root of [...document.children, ...definitions]) {
    visit(root, (node) => {
      if (!node.ref || !node.ref.includes(':')) return
      const alias = node.ref.split(':', 1)[0]
      if (owners.has(alias) && !sources.has(node.ref))
        throw penLibraryError(alias, `Could not find component "${node.ref}" in its source.`)
    })
  }
  return {
    definitions,
    variableSources,
    fonts: Object.fromEntries(fontSources),
    unavailable,
    unavailableContent: unavailable.size ? unavailablePenContent(document, unavailable) : undefined
  }
}

function assertNoScopeCollision(design: PenDocument, tokens: PenLibraryVariables): void {
  const axis = Object.keys(tokens.themes ?? {}).find((key) =>
    Object.hasOwn(design.themes ?? {}, key)
  )
  const variable = Object.keys(tokens.variables ?? {}).find((key) =>
    Object.hasOwn(design.variables ?? {}, key)
  )
  const collision = axis ?? variable
  if (collision)
    throw penLibraryError(
      tokens.alias,
      `Library name "${collision}" collides with a local theme or variable.`
    )
}

export function installLibraryDefinitions(build: Build, external: readonly PenNode[]): void {
  if (!external.length) return
  const { graph } = build
  const dependencies = graph.addPage('Linked Pen libraries')
  graph.updateNode(dependencies.id, { internalOnly: true })
  for (const child of external) createSceneNode(child, dependencies.id, build)
  const layers = graph.getChildren(dependencies.id)
  for (const layer of layers) {
    graph.updateNode(layer.id, {
      pluginData: withPluginData(
        layer.pluginData,
        OPEN_PENCIL_PLUGIN_DATA.penLibraryLayerId,
        layer.id
      )
    })
    layers.push(...graph.getChildren(layer.id))
  }
}

export function assertLinkedInstances(
  build: Build,
  imports: NonNullable<PenDocument['imports']>
): void {
  for (const [id, authored] of build.instances) {
    const alias = authored.ref?.split(':', 1)[0]
    if (!alias || !Object.hasOwn(imports, alias)) continue
    const instance = build.graph.getNode(id)
    if (instance && instance.type !== 'INSTANCE')
      throw new PenImportError([
        {
          code: 'unsupported-import',
          path: `/instances/${pointerKey(id)}`,
          nodeId: id,
          message: 'A structural override would detach this linked library instance.'
        }
      ])
  }
}
