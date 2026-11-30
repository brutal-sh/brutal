import type { PenDocument, PenNode, PenOverride, PenVariable } from './schema'

export function unavailableLibraryAlias(
  reference: string | undefined,
  unavailable: ReadonlyMap<string, string>
): string | undefined {
  if (!reference) return undefined
  const delimiter = reference.indexOf(':')
  if (delimiter <= 0) return undefined
  const alias = reference.slice(0, delimiter)
  return unavailable.has(alias) ? alias : undefined
}

export interface UnavailablePenContent {
  layers: ReadonlyMap<string, { alias: string; authored: PenNode }>
  variables: NonNullable<PenDocument['variables']>
}

export function renderablePenChildren(
  children: PenNode[],
  unavailable: UnavailablePenContent | undefined
) {
  if (!unavailable?.layers.size) return children
  const project = (node: PenNode): PenNode => {
    if (unavailable.layers.has(node.id)) return { id: node.id, type: 'frame', name: node.name }
    if (node.children) return { ...node, children: node.children.map(project) }
    return node
  }
  return children.map(project)
}

export function knownPenVariables(design: PenDocument, unavailable?: UnavailablePenContent) {
  if (!design.variables || !unavailable) return design.variables
  return Object.fromEntries(
    Object.entries(design.variables).filter(([name]) => !Object.hasOwn(unavailable.variables, name))
  )
}

function unresolvedVariables(
  definitions: NonNullable<PenDocument['variables']>,
  unavailable: ReadonlyMap<string, string>
): Map<string, string> {
  const dependents = new Map<string, Set<string>>()
  const affected = new Map<string, string>()

  function readValue(name: string, value: string | number | boolean) {
    if (typeof value !== 'string' || !value.startsWith('$')) return
    const ref = value.slice(1)
    if (Object.hasOwn(definitions, ref)) {
      if (!dependents.has(ref)) dependents.set(ref, new Set())
      dependents.get(ref)?.add(name)
    } else {
      const alias = unavailableLibraryAlias(ref, unavailable)
      if (alias) affected.set(name, alias)
    }
  }

  for (const [name, definition] of Object.entries(definitions)) {
    if (!Array.isArray(definition.value)) {
      readValue(name, definition.value)
      continue
    }
    for (const entry of definition.value) {
      readValue(name, entry.value)
      for (const axis of Object.keys(entry.theme ?? {})) {
        const alias = unavailableLibraryAlias(axis, unavailable)
        if (alias) affected.set(name, alias)
      }
    }
  }

  // Map iteration includes appended entries. Each alias and cycle is visited once.
  for (const [name, alias] of affected) {
    for (const dependent of dependents.get(name) ?? []) {
      if (!affected.has(dependent)) affected.set(dependent, alias)
    }
  }
  return affected
}

/** Include authored refs in replacements and slot suggestions as well as ordinary instances. */
function visitReferences(node: PenOverride, visit: (ref: string) => void) {
  if (node.ref) visit(node.ref)
  if (Array.isArray(node.slot)) node.slot.forEach(visit)
  for (const child of node.children ?? []) visitReferences(child, visit)
  for (const override of Object.values(node.descendants ?? {})) visitReferences(override, visit)
}

function deferredLayers(
  children: readonly PenNode[],
  unavailable: ReadonlyMap<string, string>,
  findMissingValue: (fields: PenOverride) => string | undefined
): UnavailablePenContent['layers'] {
  const layers = new Map<string, { alias: string; authored: PenNode }>()
  const users = new Map<string, Set<PenNode>>()
  function hold(authored: PenNode, alias: string) {
    if (!layers.has(authored.id)) layers.set(authored.id, { alias, authored })
  }

  function visit(node: PenNode, owner?: PenNode) {
    const containingDefinition = owner ?? (node.reusable ? node : undefined)
    const unit = containingDefinition ?? node
    // Literal text and layer labels do not resolve variables, even when they start with $.
    const {
      children,
      content: _content,
      name: _name,
      context: _context,
      href: _href,
      ...own
    } = node
    const missingSource =
      node.type === 'ref' ? unavailableLibraryAlias(node.ref, unavailable) : undefined
    const missingValue = missingSource ?? findMissingValue(own)
    // A direct missing ref already gets a placeholder. Inside a definition it also makes every
    // occurrence depend on the missing source, including instances with descendant overrides.
    if (missingValue && (!missingSource || containingDefinition)) hold(unit, missingValue)
    visitReferences(own, (ref) => {
      const unavailableAlias = unavailableLibraryAlias(ref, unavailable)
      if (unavailableAlias && (!missingSource || containingDefinition)) hold(unit, unavailableAlias)
      if (!users.has(ref)) users.set(ref, new Set())
      users.get(ref)?.add(unit)
    })
    for (const child of children ?? []) visit(child, containingDefinition)
  }
  for (const child of children) visit(child)

  // Holding a subtree hides any component definitions it owns. Hold all users of those definitions
  // in turn. Each newly held component joins the same iteration and cycles terminate by node ID.
  const hidden = new Set<string>()
  function propagate(node: PenNode, alias: string) {
    if (hidden.has(node.id)) return
    hidden.add(node.id)
    if (node.reusable) {
      for (const user of users.get(node.id) ?? []) hold(user, alias)
    }
    for (const child of node.children ?? []) propagate(child, alias)
  }
  for (const { authored, alias } of layers.values()) propagate(authored, alias)
  return layers
}

/** Locally authored dependency islands can be held intact until their source is available. */
export function unavailablePenContent(
  design: PenDocument,
  unavailable: ReadonlyMap<string, string>
): UnavailablePenContent {
  const definitions = design.variables ?? {}
  const affected = unresolvedVariables(definitions, unavailable)
  const variables: Record<string, PenVariable> = Object.fromEntries(
    [...affected.keys()].map((name) => [name, definitions[name]])
  )

  function qualifiedKey(value: unknown) {
    if (!value || typeof value !== 'object') return undefined
    for (const path of Object.keys(value)) {
      for (const segment of path.split('/')) {
        const alias = unavailableLibraryAlias(segment, unavailable)
        if (alias) return alias
      }
    }
    return undefined
  }

  function find(value: unknown, qualified = false): string | undefined {
    if (typeof value === 'string') {
      if (value.startsWith('$')) {
        const ref = value.slice(1)
        return Object.hasOwn(definitions, ref)
          ? affected.get(ref)
          : unavailableLibraryAlias(ref, unavailable)
      }
      if (qualified) return unavailableLibraryAlias(value, unavailable)
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        const alias = find(item, qualified)
        if (alias) return alias
      }
      return undefined
    }
    if (!value || typeof value !== 'object') return undefined
    for (const [key, child] of Object.entries(value)) {
      if (key === 'theme' || key === 'descendants') {
        const alias = qualifiedKey(child)
        if (alias) return alias
      }
      const alias = find(child, key === 'slot')
      if (alias) return alias
    }
    return undefined
  }

  return { layers: deferredLayers(design.children, unavailable, find), variables }
}
