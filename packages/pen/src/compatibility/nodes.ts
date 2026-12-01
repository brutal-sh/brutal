import * as v from 'valibot'

import { inspectNote } from '../notes'
import {
  PEN_PAGED_VERSION,
  penBrowserSchema,
  type PenDocument,
  type PenNode,
  type PenOverride
} from '../schema'
import {
  pointerKey,
  type DiagnosticReporter,
  type NodeLocation,
  type PenImportDiagnostic
} from './diagnostics'
import { inspectGraphics } from './graphics'

const NODE_TYPES = new Set([
  'frame',
  'rectangle',
  'ellipse',
  'polygon',
  'group',
  'text',
  'icon_font',
  'path',
  'line',
  'icon',
  'ref',
  'script',
  'note'
])

interface InspectionContext {
  doc: PenDocument
  diagnostics: PenImportDiagnostic[]
  add: DiagnosticReporter
  components: Set<string>
  ids?: Set<string>
}

function collectComponents(nodes: PenOverride[], components: Set<string>) {
  for (const node of nodes) {
    if (node.reusable && node.type === 'frame' && node.id) components.add(node.id)
    if (node.children) collectComponents(node.children, components)
  }
}

function validSlot(node: PenOverride, location: NodeLocation): boolean {
  return (
    !location.override &&
    location.inComponent &&
    node.type === 'frame' &&
    !node.reusable &&
    !node.children?.length
  )
}

function inspectSlots(node: PenOverride, location: NodeLocation, context: InspectionContext) {
  const { path, nodeId, override } = location
  const { add, components } = context
  if (Array.isArray(node.slot)) {
    if (!validSlot(node, location))
      add(
        'unsupported-slot',
        `${path}/slot`,
        'Slots must be empty frames inside a component definition.',
        nodeId
      )
    for (const [index, suggestion] of node.slot.entries()) {
      if (!components.has(suggestion))
        add(
          'unsupported-slot',
          `${path}/slot/${index}`,
          'Slot suggestions must reference a frame component in this document.',
          nodeId
        )
    }
  } else if (override && node.slot !== undefined) {
    add(
      'unsupported-slot',
      `${path}/slot`,
      'Changing slot definitions through instance overrides is not supported.',
      nodeId
    )
  }
}

function inspectNodeType(node: PenOverride, location: NodeLocation, add: DiagnosticReporter) {
  const { path, nodeId } = location
  if (node.type !== undefined && !NODE_TYPES.has(node.type))
    add(
      'unsupported-node',
      `${path}/type`,
      `Node type ${node.type} has no equivalent editor behavior.`,
      nodeId
    )
  if (node.type === 'script' && node.children?.length)
    add(
      'unsupported-node',
      `${path}/children`,
      'Script output is derived; authored children are not supported.',
      nodeId
    )
  if (node.type === 'icon_font' && location.inAuthoredInstanceChildren)
    add('unsupported-font', `${path}/type`, 'This legacy icon font would be saved as text.', nodeId)
}

function inspectLocalInstanceChildren(
  node: PenOverride,
  { path, nodeId, override }: NodeLocation,
  { add, components }: InspectionContext
): void {
  if (
    node.type === 'ref' &&
    node.children !== undefined &&
    (!node.ref ||
      !components.has(node.ref) ||
      node.reusable ||
      override ||
      Object.keys(node.descendants ?? {}).length > 0)
  ) {
    add(
      'unsupported-component',
      `${path}/children`,
      'Authored instance children require a reusable frame and cannot be combined with descendant overrides.',
      nodeId
    )
  }
}

function inspectReusable(node: PenOverride, location: NodeLocation, add: DiagnosticReporter) {
  if (typeof node.reusable === 'object') {
    add(
      'unsupported-component',
      `${location.path}/reusable`,
      'Variant axes and values cannot be preserved.',
      location.nodeId
    )
    return
  }
  if (node.reusable && node.type !== 'frame' && node.type !== 'script' && node.type !== 'note') {
    add(
      'unsupported-component',
      `${location.path}/reusable`,
      'Only frame and Script components retain linked instances; this component would become plain copies.',
      location.nodeId
    )
  }
}

function visit(
  node: PenOverride,
  location: NodeLocation,
  context: InspectionContext,
  directPageChild = false
) {
  const { path, inComponent, override } = location
  const nodeId = node.id ?? location.nodeId
  const current = { ...location, nodeId }
  if (!override && node.id !== undefined) inspectIdentity(node.id, path, context)
  if (directPageChild && node.type === 'browser') {
    const parsed = v.safeParse(penBrowserSchema, node)
    if (!parsed.success) {
      for (const issue of parsed.issues) {
        const keyPath = issue.path?.map((item) => pointerKey(String(item.key))).join('/')
        context.add(
          'unsupported-field',
          keyPath ? `${path}/${keyPath}` : path,
          issue.message,
          nodeId
        )
      }
    }
    return
  }
  inspectNodeType(node, current, context.add)
  if (context.ids && node.type === 'line')
    context.add(
      'unsupported-node',
      `${path}/type`,
      'Use a path instead of a legacy line in a paged Pen document.',
      nodeId
    )
  context.diagnostics.push(...inspectNote(node, context.doc, { path }))
  inspectReusable(node, current, context.add)
  inspectLocalInstanceChildren(node, current, context)
  inspectSlots(node, current, context)
  inspectGraphics(node, current, context.add)
  const childComponent = node.type === 'ref' ? false : inComponent || !!node.reusable
  node.children?.forEach((child, index) =>
    visit(
      child,
      {
        path: `${path}/children/${index}`,
        inComponent: childComponent,
        inAuthoredInstanceChildren: location.inAuthoredInstanceChildren || node.type === 'ref',
        override
      },
      context
    )
  )
  for (const [key, descendant] of Object.entries(node.descendants ?? {})) {
    visit(
      descendant,
      {
        path: `${path}/descendants/${pointerKey(key)}`,
        nodeId,
        inComponent: false,
        override: true
      },
      context
    )
  }
}

const PAGE_FIELDS = new Set(['type', 'id', 'name', 'children'])

function inspectIdentity(id: string, path: string, { ids, add }: InspectionContext): void {
  if (!ids) return
  if (!id || id.includes('/')) {
    add('unsupported-field', `${path}/id`, 'Pen IDs must be nonempty and cannot contain /.')
  } else if (ids.has(id)) {
    add('unsupported-field', `${path}/id`, `Pen ID ${id} is used more than once.`, id)
  }
  ids.add(id)
}

function inspectPage(page: PenNode, path: string, context: InspectionContext): void {
  if (page.type !== 'page') {
    context.add(
      'unsupported-node',
      `${path}/type`,
      'A Pen 2.26 document must contain pages at its root.',
      page.id
    )
    return
  }
  inspectIdentity(page.id, path, context)
  for (const key of Object.keys(page)) {
    if (!PAGE_FIELDS.has(key))
      context.add(
        'unsupported-field',
        `${path}/${pointerKey(key)}`,
        `The editor cannot preserve Pen page property ${key}.`,
        page.id
      )
  }
  page.children?.forEach((child, index) =>
    visit(
      child,
      { path: `${path}/children/${index}`, inComponent: false, override: false },
      context,
      true
    )
  )
}

export function inspectChildren(
  doc: PenDocument,
  diagnostics: PenImportDiagnostic[],
  add: DiagnosticReporter,
  linkedDefinitionCount: number
) {
  const components = new Set<string>()
  collectComponents(doc.children, components)
  const paged = doc.version === PEN_PAGED_VERSION
  const context = { doc, diagnostics, add, components, ids: paged ? new Set<string>() : undefined }
  const authoredCount = doc.children.length - linkedDefinitionCount
  if (paged && authoredCount === 0)
    add('unsupported-field', '/children', 'A Pen 2.26 document must contain at least one page.')
  doc.children.forEach((node, index) => {
    const path = `/children/${index}`
    if (paged && index < authoredCount) inspectPage(node, path, context)
    else visit(node, { path, inComponent: false, override: false }, context)
  })
}
