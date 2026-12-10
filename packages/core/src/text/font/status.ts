import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import { DEFAULT_FONT_FAMILY } from '#core/constants'
import { documentFontScope, documentFontSource } from '#core/text/font/document'
import type { FontLoadedSource, FontUnavailableReason } from '#core/text/font/sources'
import { fontManager, type FontManager } from '#core/text/fonts'
import { collectNodeFontFaces } from '#core/text/requirements'

export type FontFaceStatus = 'available' | 'substituted' | 'unresolved'

export interface DocumentFontFaceStatus {
  library?: string
  /** Only the declared file can supply this face, even when a host font shares its name. */
  missingDocumentFile?: true
  family: string
  style: string
  status: FontFaceStatus
  source: FontLoadedSource | null
  substituteFamily: string | null
  /** Why the requested face could not be loaded, when the host reported a reason. */
  reason: FontUnavailableReason | null
  nodeIds: string[]
  nodeNames: string[]
}

export interface DocumentFontStatus {
  faithful: boolean
  faces: DocumentFontFaceStatus[]
  issues: DocumentFontFaceStatus[]
}

interface MutableFontFaceUse {
  scope?: string
  family: string
  style: string
  nodeIds: Set<string>
  nodeNames: Set<string>
}

/** The text nodes under each root, and each root that is itself text. */
function rootTextNodes(graph: SceneGraph, rootIds: readonly string[]): SceneNode[] {
  return rootIds.flatMap((rootId) => {
    const root = graph.getNode(rootId)
    if (!root) return []
    const nodes = [root, ...graph.flattenTree(rootId).map(({ node }) => node)]
    return nodes.filter((node) => node.type === 'TEXT')
  })
}

function collectFaceUses(graph: SceneGraph, rootIds: readonly string[]): MutableFontFaceUse[] {
  const uses = new Map<string, MutableFontFaceUse>()
  for (const node of rootTextNodes(graph, rootIds)) {
    const scope = documentFontScope(node)
    for (const { family, style } of collectNodeFontFaces(node)) {
      const key = JSON.stringify([scope, family, style])
      const use = uses.get(key) ?? {
        scope,
        family,
        style,
        nodeIds: new Set<string>(),
        nodeNames: new Set<string>()
      }
      use.nodeIds.add(node.id)
      use.nodeNames.add(node.name)
      uses.set(key, use)
    }
  }
  return [...uses.values()]
}

function faceStatus(
  graph: SceneGraph,
  use: MutableFontFaceUse,
  manager: FontManager
): DocumentFontFaceStatus {
  const linked = documentFontSource(graph, use.family, use.style, use.scope)
  let exactSource: FontLoadedSource | null = null
  if (linked === undefined) exactSource = manager.loadedFontSource(use.family, use.style)
  else if (linked) exactSource = 'registered'
  const library = use.scope ? { library: use.scope } : {}
  if (exactSource) {
    return {
      ...library,
      family: use.family,
      style: use.style,
      status: 'available',
      source: exactSource,
      substituteFamily: null,
      reason: null,
      nodeIds: [...use.nodeIds],
      nodeNames: [...use.nodeNames]
    }
  }

  if (linked === undefined && manager.isLoaded(use.family)) {
    return {
      ...library,
      family: use.family,
      style: use.style,
      status: 'substituted',
      source: null,
      substituteFamily: use.family,
      reason: manager.unavailableReason(use.family, use.style),
      nodeIds: [...use.nodeIds],
      nodeNames: [...use.nodeNames]
    }
  }

  const defaultSource = manager.loadedFontSource(DEFAULT_FONT_FAMILY, 'Regular')
  return {
    ...library,
    family: use.family,
    style: use.style,
    status: defaultSource ? 'substituted' : 'unresolved',
    source: null,
    substituteFamily: defaultSource ? DEFAULT_FONT_FAMILY : null,
    ...(linked === null && { missingDocumentFile: true as const }),
    reason: linked === null ? null : manager.unavailableReason(use.family, use.style),
    nodeIds: [...use.nodeIds],
    nodeNames: [...use.nodeNames]
  }
}

export function documentFontStatus(
  graph: SceneGraph,
  rootIds: string | readonly string[],
  manager: FontManager = fontManager
): DocumentFontStatus {
  const roots = typeof rootIds === 'string' ? [rootIds] : rootIds
  const faces = collectFaceUses(graph, roots)
    .map((use) => faceStatus(graph, use, manager))
    .sort((a, b) => a.family.localeCompare(b.family) || a.style.localeCompare(b.style))
  const issues = faces.filter((face) => face.status !== 'available')
  return { faithful: issues.length === 0, faces, issues }
}
