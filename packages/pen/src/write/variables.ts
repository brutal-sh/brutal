import { isEqual } from 'es-toolkit'
import * as v from 'valibot'

import type {
  SceneGraph,
  SceneNode,
  VariableValue,
  Variable,
  VariableCollection
} from '@open-pencil/scene-graph'
import { colorToHex8 } from '@open-pencil/scene-graph/color'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  hasPluginData,
  readPluginData,
  withoutPluginData
} from '@open-pencil/scene-graph/plugin-data'
import { SCRIPT_INPUT_BINDING_PREFIX, scriptOfNode } from '@open-pencil/scene-graph/scripts'
import { paintBindingTarget } from '@open-pencil/scene-graph/variables'

import { libraryVariableValue } from '../library-variables'
import {
  penMeshPaintSchema,
  type PenPaint,
  type PenDocument,
  type PenNode,
  type PenVariableScalar
} from '../schema'
import type { PenExportDiagnostic } from './diagnostics'

const FIELDS: Record<string, string> = {
  visible: 'enabled',
  opacity: 'opacity',
  width: 'width',
  height: 'height',
  itemSpacing: 'gap',
  cornerRadius: 'cornerRadius',
  strokeWeight: 'strokeWidth',
  fontFamily: 'fontFamily',
  fontSize: 'fontSize'
}
const SIDES = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']
const CORNERS = ['topLeftRadius', 'topRightRadius', 'bottomRightRadius', 'bottomLeftRadius']

function hasCollectionMetadata(collection: VariableCollection): boolean {
  return !!(
    collection.key ||
    collection.version ||
    collection.modeAttribute ||
    withoutPluginData(collection.pluginData ?? [], [
      OPEN_PENCIL_PLUGIN_DATA.penLocalThemeCollection
    ]).length ||
    collection.modes.some((mode) => mode.condition)
  )
}

function hasVariableMetadata(variable: Variable): boolean {
  return !!(
    variable.description ||
    variable.hiddenFromPublishing ||
    variable.key ||
    variable.version ||
    variable.expressions ||
    variable.codeSyntax ||
    variable.pluginData?.length ||
    (variable.unit && variable.unit !== 'none') ||
    variable.scopes?.some((scope) => scope !== 'ALL_SCOPES')
  )
}

function writeMeshColorReference(
  paint: PenPaint | undefined,
  index: number | undefined,
  ref: string
): boolean {
  if (index === undefined) return false
  const mesh = v.safeParse(penMeshPaintSchema, paint)
  if (
    !mesh.success ||
    mesh.output.colors?.[index] === undefined ||
    !paint ||
    typeof paint === 'string'
  )
    return false
  mesh.output.colors[index] = ref
  paint.colors = mesh.output.colors
  return true
}

function linkedCollections(graph: SceneGraph, diagnostics: PenExportDiagnostic[]) {
  const imports = readPluginData(
    graph.getNode(graph.rootId)?.pluginData,
    OPEN_PENCIL_PLUGIN_DATA.penLibraryImports
  )
  return new Map(
    [...graph.variableCollections.values()].flatMap((collection) => {
      const source = readPluginData(
        collection.pluginData,
        OPEN_PENCIL_PLUGIN_DATA.penLibraryCollection
      )
      if (!source || !imports || !Object.hasOwn(imports, source.alias)) return []
      const modes = new Map(
        collection.modes.flatMap((mode) =>
          Object.hasOwn(source.modes, mode.name)
            ? [[mode.modeId, source.modes[mode.name]] as const]
            : []
        )
      )
      const currentDefault = collection.modes.find(
        (mode) => mode.modeId === collection.defaultModeId
      )
      if (
        collection.name !== source.name ||
        modes.size !== Object.keys(source.modes).length ||
        modes.size !== collection.modes.length ||
        currentDefault?.name !== source.defaultMode
      )
        diagnostics.push({
          path: `/variables/collections/${collection.id}`,
          message:
            'A linked library theme changed locally. Update the source library before exporting.'
        })
      return [[collection.id, modes] as const]
    })
  )
}

function registerLinkedNames(
  graph: SceneGraph,
  diagnostics: PenExportDiagnostic[],
  collections: ReturnType<typeof linkedCollections>
): Map<string, string> {
  const result = new Map<string, string>()
  for (const variable of graph.variables.values()) {
    if (!collections.has(variable.collectionId)) continue
    const source = readPluginData(variable.pluginData, OPEN_PENCIL_PLUGIN_DATA.penLibraryVariable)
    const collection = graph.variableCollections.get(variable.collectionId)
    const values = Object.fromEntries(
      (collection?.modes ?? []).map((mode) => [
        mode.name,
        libraryVariableValue(variable.valuesByMode[mode.modeId], (id) => graph.variables.get(id))
      ])
    )
    if (
      !source ||
      variable.name !== source.name ||
      variable.type !== source.type ||
      !isEqual(values, source.values)
    )
      diagnostics.push({
        path: `/variables/${variable.name}`,
        message:
          'A linked library variable changed locally. Update the source library before exporting.'
      })
    result.set(variable.id, source?.name ?? variable.name)
  }
  return result
}

type ThemeMode = { name: string; condition: Record<string, string> }

function authoredThemes(graph: SceneGraph, diagnostics: PenExportDiagnostic[]) {
  const themes: NonNullable<PenDocument['themes']> = {}
  const collections = new Map<string, Map<string, ThemeMode>>()
  const deferred = hasPluginData(
    graph.getNode(graph.rootId)?.pluginData,
    OPEN_PENCIL_PLUGIN_DATA.penMissingLibraryImports
  )
  const field = OPEN_PENCIL_PLUGIN_DATA.penLocalThemeCollection
  for (const collection of graph.variableCollections.values()) {
    if (!hasPluginData(collection.pluginData, field)) continue
    const source = readPluginData(collection.pluginData, field)
    const valid =
      source &&
      collection.modes.length === Object.keys(source.modes).length &&
      collection.modes.every(({ modeId }) => Object.hasOwn(source.modes, modeId)) &&
      Object.hasOwn(source.modes, collection.defaultModeId) &&
      !Object.keys(source.axes).some((axis) => Object.hasOwn(themes, axis))
    if (!source || !valid) {
      if (deferred || !source)
        diagnostics.push({
          path: `/variables/collections/${collection.id}`,
          message:
            'The original theme modes could not be restored. Reconnect the library before changing these modes.'
        })
      continue
    }
    const first = source.modes[collection.defaultModeId]
    for (const [axis, choices] of Object.entries(source.axes)) {
      const choice = first[axis]
      themes[axis] =
        choice === choices[0] || !choices.includes(choice)
          ? choices
          : [choice, ...choices.filter((value) => value !== choice)]
    }
    collections.set(
      collection.id,
      new Map(
        collection.modes.map(({ modeId, name }) => [
          modeId,
          { name, condition: source.modes[modeId] }
        ])
      )
    )
  }
  return { themes, collections }
}

/** Imported axes keep their conditions. Native collections without Pen source have one axis. */
export function writeVariables(graph: SceneGraph, diagnostics: PenExportDiagnostic[]) {
  const { themes, collections: axes } = authoredThemes(graph, diagnostics)
  const variables: NonNullable<PenDocument['variables']> = {}
  const linked = linkedCollections(graph, diagnostics)
  const names = registerLinkedNames(graph, diagnostics, linked)
  const usedNames = new Set(names.values())
  const usedAxes = new Set(Object.keys(themes))
  const problem = (path: string, message: string, nodeId?: string) =>
    diagnostics.push({ path, message, nodeId })
  const unique = (base: string, used: Set<string>) => {
    let name = base
    let suffix = 2
    while (used.has(name)) name = `${base}_${suffix++}`
    used.add(name)
    return name
  }
  for (const collection of graph.variableCollections.values()) {
    if (linked.has(collection.id)) continue
    if (hasCollectionMetadata(collection))
      problem(
        `/variables/collections/${collection.id}`,
        'Library, conditional, attribute or plugin metadata on variable collections is not supported.'
      )
    if (axes.has(collection.id)) continue
    const axis = unique(collection.name || 'Theme', usedAxes)
    const usedModes = new Set<string>()
    const ordered = [...collection.modes].sort(
      (a, b) =>
        Number(b.modeId === collection.defaultModeId) -
        Number(a.modeId === collection.defaultModeId)
    )
    const modes = new Map(
      ordered.map((mode) => {
        const name = unique(mode.name || 'Default', usedModes)
        return [
          mode.modeId,
          { name, condition: collection.modes.length > 1 ? { [axis]: name } : {} }
        ]
      })
    )
    axes.set(collection.id, modes)
    if (modes.size > 1) themes[axis] = [...modes.values()].map(({ name }) => name)
  }
  for (const variable of graph.variables.values())
    if (!names.has(variable.id))
      names.set(variable.id, unique(variable.name || 'Variable', usedNames))

  function value(raw: VariableValue | undefined, path: string): PenVariableScalar {
    if (typeof raw === 'string' && raw.startsWith('$') && raw.length > 1) {
      problem(
        path,
        'Literal strings beginning with $ would be read as variable references; use a different literal or keep the .fig original.'
      )
      return ''
    }
    if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') return raw
    if (raw && 'r' in raw) return colorToHex8(raw)
    if (raw && 'aliasId' in raw) {
      const name = names.get(raw.aliasId)
      if (name) return `$${name}`
    }
    problem(
      path,
      'Missing values, unresolved aliases and variable expressions cannot be represented.'
    )
    return ''
  }
  for (const variable of graph.variables.values()) {
    if (linked.has(variable.collectionId)) continue
    const name = names.get(variable.id)
    const collection = graph.variableCollections.get(variable.collectionId)
    const axis = axes.get(variable.collectionId)
    if (!name || !collection || !axis) {
      problem(`/variables/${variable.id}`, 'The variable has no valid collection.')
      continue
    }
    if (hasVariableMetadata(variable))
      problem(
        `/variables/${name}`,
        'Variable publishing, units, scopes, code or expression metadata is not supported.'
      )
    const type = variable.type === 'FLOAT' ? 'number' : variable.type.toLowerCase()
    variables[name] = {
      type,
      value:
        axis.size > 1
          ? [...axis].map(([id, { name: mode, condition }]) => ({
              value: value(variable.valuesByMode[id], `/variables/${name}/${mode}`),
              theme: condition
            }))
          : value(variable.valuesByMode[collection.defaultModeId], `/variables/${name}`)
    }
  }

  function theme(
    modes: Record<string, string>,
    path: string,
    nodeId: string
  ): Record<string, string> {
    const result: Record<string, string> = {}
    for (const [collectionId, modeId] of Object.entries(modes)) {
      const imported = linked.get(collectionId)?.get(modeId)
      if (imported) {
        Object.assign(result, imported)
        continue
      }
      const axis = axes.get(collectionId)
      const mode = axis?.get(modeId)
      if (!mode) problem(path, 'A theme override references a missing collection or mode.', nodeId)
      else Object.assign(result, mode.condition)
    }
    return result
  }
  function applyPaintBinding(
    node: SceneNode,
    pen: PenNode,
    field: string,
    ref: string,
    path: string
  ) {
    const target = paintBindingTarget(field)
    const paints = target?.list === 'fills' ? pen.fill : pen.stroke
    const paint = target && Array.isArray(paints) ? paints[target.index] : undefined
    if (target?.colorIndex !== undefined) {
      if (!writeMeshColorReference(paint, target.colorIndex, ref))
        problem(
          `${path}/boundVariables/${field}`,
          'A mesh color binding no longer names a mesh vertex.',
          node.id
        )
      return
    }
    if (paint && typeof paint === 'object' && paint.type === 'color') {
      const source = target?.list === 'fills' ? node.fills : node.strokes
      const original = target ? source[target.index] : undefined
      if (original && Math.abs(original.opacity - original.color.a) > 1e-8) {
        problem(
          `${path}/boundVariables/${field}`,
          'Bound color with independent paint opacity cannot be preserved by .pen color references.',
          node.id
        )
      }
      paint.color = ref
    } else
      problem(
        `${path}/boundVariables/${field}`,
        `Binding ${field} is not supported by the .pen reader.`,
        node.id
      )
  }

  function apply(node: SceneNode, pen: PenNode, path: string, topLevel: boolean) {
    const root = graph.getNode(graph.rootId)
    const page = node.parentId ? graph.getNode(node.parentId) : undefined
    const modes = topLevel
      ? {
          ...Object.fromEntries(
            [...graph.activeMode].filter(([id]) => axes.has(id) || linked.has(id))
          ),
          ...root?.variableModes,
          ...page?.variableModes,
          ...node.variableModes
        }
      : node.variableModes
    const selected = theme(modes, `${path}/theme`, node.id)
    if (Object.keys(selected).length) pen.theme = selected
    for (const [field, variableId] of Object.entries(node.boundVariables)) {
      const name = names.get(variableId)
      if (!name) {
        problem(
          `${path}/boundVariables/${field}`,
          'The binding references a missing variable.',
          node.id
        )
        continue
      }
      const ref = `$${name}`
      if (field.startsWith(SCRIPT_INPUT_BINDING_PREFIX) && scriptOfNode(node)) {
        if (pen.inputs)
          pen.inputs = { ...pen.inputs, [field.slice(SCRIPT_INPUT_BINDING_PREFIX.length)]: ref }
      } else if (FIELDS[field]) pen[FIELDS[field]] = ref
      else if (SIDES.includes(field) && Array.isArray(pen.padding))
        pen.padding[SIDES.indexOf(field)] = ref
      else if (CORNERS.includes(field) && Array.isArray(pen.cornerRadius))
        pen.cornerRadius[CORNERS.indexOf(field)] = ref
      else applyPaintBinding(node, pen, field, ref, path)
    }
  }
  return { themes, variables, apply }
}
