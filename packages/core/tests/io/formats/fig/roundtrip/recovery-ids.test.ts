import { expect, test } from 'bun:test'

import { expectDefined } from '#core-tests/helpers/assert'

import { exportFigFile, parseFigFile, populateFigPage } from '@open-pencil/core/io/formats/fig'
import { SceneGraph } from '@open-pencil/scene-graph'
import {
  boundEndpoint,
  buildConnectorSublayers,
  layoutConnector
} from '@open-pencil/scene-graph/connectors'

test('local recovery retains layer, parent and connector IDs across lazy page reads and saves', async () => {
  const graph = new SceneGraph()
  const page = graph.createNodeWithId('local-page', 'CANVAS', graph.rootId, {
    name: 'Linked design'
  })
  const frame = graph.createNodeWithId('pen-frame', 'FRAME', page.id, {
    width: 320,
    height: 240
  })
  const from = graph.createNodeWithId('pen-from', 'RECTANGLE', frame.id, {
    width: 174,
    height: 84
  })
  const to = graph.createNodeWithId('pen-to', 'RECTANGLE', frame.id, {
    x: 210,
    width: 100,
    height: 84
  })
  const connector = graph.createNodeWithId('pen-connector', 'CONNECTOR', frame.id, {
    width: 100,
    height: 30,
    connectorStart: boundEndpoint(from.id, 'RIGHT'),
    connectorEnd: boundEndpoint(to.id, 'LEFT')
  })
  buildConnectorSublayers(graph, connector)
  layoutConnector(graph, connector)
  let recoveryLayerIds: Array<[string, string]> = []
  const onRecoveryLayerIds = (ids: Array<[string, string]>) => {
    recoveryLayerIds = ids
  }
  const first = Uint8Array.from(await exportFigFile(graph, { onRecoveryLayerIds })).buffer
  const restored = await parseFigFile(first, { populate: 'first-page', recoveryLayerIds })
  expect(restored.getNode(from.id)).toBeUndefined()
  expect(populateFigPage(restored, page.id)).toBe(true)
  expect(restored.getNode(frame.id)?.parentId).toBe(page.id)
  expect(restored.getNode(from.id)).toMatchObject({ parentId: frame.id, width: 174 })
  expect(restored.getNode(connector.id)).toMatchObject({
    parentId: frame.id,
    connectorStart: { nodeId: from.id },
    connectorEnd: { nodeId: to.id }
  })

  const copied = Uint8Array.from(await exportFigFile(restored, { onRecoveryLayerIds })).buffer
  const recoveredAgain = await parseFigFile(copied, { recoveryLayerIds })
  expect(recoveredAgain.getNode(from.id)?.width).toBe(174)

  restored.updateNode(from.id, { width: 181 })
  const saved = Uint8Array.from(await exportFigFile(restored, { onRecoveryLayerIds })).buffer
  const reopened = await parseFigFile(saved, { recoveryLayerIds })
  expect(reopened.getNode(from.id)?.width).toBe(181)
  expect(reopened.getNode(connector.id)?.connectorEnd?.nodeId).toBe(to.id)

  const ordinary = await parseFigFile(saved)
  expect(ordinary.getNode(from.id)).toBeUndefined()
  const [oldGuid] = expectDefined(recoveryLayerIds.find(([, id]) => id === from.id))
  expect(ordinary.getNode(oldGuid)?.width).toBe(181)
})
