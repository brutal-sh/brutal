import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import {
  issueAction,
  issueDetail,
  issueSwatch,
  ruleHelp,
  ruleTitle,
  type DesignCheckMessages
} from '@/app/editor/design-check/format'
import type { DesignIssue, DesignIssueGroup } from '@/app/editor/design-check/issues'
import { IconFrame, sceneNodeIcon } from '@/components/icons'

import type { BatchFinding, IssueGroupView, IssueRowView } from './types'

/** What a row reads besides its issue: the document as it is now, and who is looking. */
export interface RowContext {
  graph: SceneGraph
  messages: DesignCheckMessages
  currentPageId: string
  selectedIds: ReadonlySet<string>
}

function isHidden(graph: SceneGraph, nodeId: string): boolean {
  let node = graph.getNode(nodeId)
  while (node) {
    if (!node.visible) return true
    node = node.parentId ? graph.getNode(node.parentId) : undefined
  }
  return false
}

function canFixTextSize(issue: DesignIssue, node: SceneNode): boolean {
  return (
    node.type === 'TEXT' &&
    !node.locked &&
    !node.textStyleId &&
    !node.boundVariables.fontSize &&
    node.styleRuns.length === 0 &&
    node.fontSize === issue.data?.fontSize
  )
}

function batchFinding(issue: DesignIssue, node: SceneNode | undefined): BatchFinding {
  let fix = node && !node.locked ? issue.fix : undefined
  const suggestion = issue.suggestions?.[0]
  if (node && !node.locked && suggestion?.kind === 'adjust-text-contrast') fix = suggestion
  if (node && issue.ruleId === 'min-text-size' && canFixTextSize(issue, node)) fix = suggestion
  return { id: issue.id, fix: fix ? { nodeId: issue.nodeId, fix } : null }
}

/** An issue's row, with its layer as it is now; a layer deleted since the check shows as missing. */
export function issueRowView(issue: DesignIssue, context: RowContext): IssueRowView {
  const { graph, messages } = context
  const node = graph.getNode(issue.nodeId)
  const onOtherPage = issue.pageId !== context.currentPageId
  return {
    issue,
    layerName: node?.name ?? issue.nodeName,
    layerIcon: node ? sceneNodeIcon(node) : IconFrame,
    detail: issueDetail(issue, messages),
    swatch: issueSwatch(issue),
    action:
      node && (issue.ruleId !== 'min-text-size' || canFixTextSize(issue, node))
        ? issueAction(issue, messages)
        : null,
    hidden: node ? isHidden(graph, node.id) : false,
    missing: !node,
    selected: context.selectedIds.has(issue.nodeId),
    pageLabel: onOtherPage
      ? messages.onPage({ page: graph.getNode(issue.pageId)?.name ?? '' })
      : null
  }
}

/**
 * A rule's group with its first `shownRows` rows: each row reads its layer and a large page has
 * thousands of issues, so only rows on screen are built. Fixes skip deleted layers either way.
 */
export function issueGroupView(
  group: DesignIssueGroup,
  shownRows: number,
  context: RowContext
): IssueGroupView {
  const fixes = group.issues.flatMap(({ nodeId, fix }) =>
    fix && context.graph.getNode(nodeId) ? [{ nodeId, fix }] : []
  )
  const canChooseBatch =
    fixes.length > 0 || group.ruleId === 'min-text-size' || group.ruleId === 'color-contrast'
  return {
    ruleId: group.ruleId,
    severity: group.severity,
    title: ruleTitle(group.ruleId, context.messages),
    help: ruleHelp(group.ruleId, context.messages),
    count: group.issues.length,
    rows: group.issues.slice(0, shownRows).map((issue) => issueRowView(issue, context)),
    fixes,
    batchFindings: canChooseBatch
      ? group.issues.map((issue) => batchFinding(issue, context.graph.getNode(issue.nodeId)))
      : [],
    bindsOnly: fixes.every(({ fix }) => fix.kind === 'bind-variable')
  }
}
