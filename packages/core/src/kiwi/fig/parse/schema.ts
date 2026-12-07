import * as v from 'valibot'

import type { SceneNode, Variable, VariableCollection } from '@open-pencil/scene-graph'

const serializedNodeShapeSchema = v.looseObject({
  id: v.string(),
  type: v.string(),
  parentId: v.nullable(v.string()),
  childIds: v.array(v.string()),
  // Asset keys fall back to `source.id`, which is null for nodes that never came from a file.
  source: v.looseObject({ id: v.nullable(v.string()) })
})

const serializedVariableShapeSchema = v.looseObject({
  id: v.string(),
  collectionId: v.string(),
  valuesByMode: v.record(v.string(), v.unknown())
})

const serializedCollectionShapeSchema = v.looseObject({
  id: v.string(),
  modes: v.array(v.unknown()),
  variableIds: v.array(v.string())
})

/**
 * Library revisions come from shared catalogs. Nodes, variables and collections are checked for
 * the fields deserialization and integrity validation dereference; the remaining fields pass
 * through, since a full SceneNode schema would duplicate the Scene Graph types.
 */
export const serializedNodeSchema = v.custom<SceneNode>((value) =>
  v.is(serializedNodeShapeSchema, value)
)
export const serializedVariableSchema = v.custom<Variable>((value) =>
  v.is(serializedVariableShapeSchema, value)
)
export const serializedCollectionSchema = v.custom<VariableCollection>((value) =>
  v.is(serializedCollectionShapeSchema, value)
)
