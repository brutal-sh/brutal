import type { SkPicture } from 'canvaskit-wasm'

import type { SceneNode, VectorRegion, VectorVertex } from '@open-pencil/scene-graph'
import type { Color, Rect, Vector } from '@open-pencil/scene-graph/primitives'
import type { SnapGuide } from '@open-pencil/scene-graph/snap'

import type { GuideOverlayState } from '#core/canvas/guides/types'
import type { DesignIssueOverlay } from '#core/canvas/issues/types'
import type { BackdropPixelScope, BackdropReplay } from '#core/canvas/scene/backdrop'
import type { ConnectorTarget } from '#core/editor/connectors/attach'
import type { ShapeHandleHover, GradientEdit, PencilState } from '#core/editor/types'
import type { RotationPreview } from '#core/geometry'
import type { TextEditor } from '#core/text/editor'
import type { FontResolutionSnapshot } from '#core/text/resolver'

/** Selection chrome on the canvas and the text drawn on it, such as size pills and ruler badges. */
export interface SelectionTheme {
  color: Color
  foreground: Color
}

export interface RulerTheme {
  background: Color
  tick: Color
  text: Color
}

export type MeasurementMode = 'off' | 'shallow' | 'deep'

/** Where a collaborator or an agent is working, in world coordinates. */
export interface PresenceCursor {
  /** Who it is, kept between updates; editors use it to glide a cursor rather than jump it. */
  id?: string
  kind: 'person' | 'agent'
  name: string
  model?: string
  /** This person or agent's color. */
  color: Color
  x: number
  y: number
  selection?: string[]
  /** Outlines in world coordinates of what is not a layer yet, such as streamed JSX. */
  outline?: Rect[]
}

export interface RenderOverlays {
  /** The painter-order prefix being replayed for a shader backdrop. */
  backdropReplay?: BackdropReplay
  /** Backdrop pixels and shader output borrowed only during this scene draw. */
  backdropPixels?: BackdropPixelScope
  /** Whether the canvas previews: it draws the design without labels or editing outlines. */
  playing?: boolean
  /** Nodes a previewing canvas draws from its preview session instead of the document. */
  /** Layers a previewing canvas leaves to its live islands. */
  playIslands?: ReadonlySet<string>
  hoveredNodeId?: string | null
  /** Draw the pixel grid when zoomed in far enough. */
  showPixelGrid?: boolean
  /** The gradient whose handles to draw in place of the selection. */
  gradientEdit?: GradientEdit | null
  transforming?: boolean
  measurementMode?: MeasurementMode
  enteredContainerId?: string | null
  editingTextId?: string | null
  textEditor?: TextEditor | null
  marquee?: Rect | null
  snapGuides?: SnapGuide[]
  guides?: GuideOverlayState
  rotationPreview?: RotationPreview | null
  dropTargetId?: string | null
  layoutInsertIndicator?: {
    x: number
    y: number
    length: number
    direction: 'HORIZONTAL' | 'VERTICAL'
  } | null
  autoLayoutHover?: {
    nodeId: string
    kind: 'frame' | 'children' | 'spacing' | 'spacing-value' | 'padding' | 'padding-value'
    index?: number
    side?: 'top' | 'right' | 'bottom' | 'left'
  } | null
  /** The selected shape's handles and the label of the one in use. */
  shapeHandleHover?: ShapeHandleHover | null
  /** The layer a connector end would attach to, outlined with its magnets. */
  connectorTarget?: ConnectorTarget | null
  penState?: {
    vertices: Vector[]
    segments: Array<{
      start: number
      end: number
      tangentStart: Vector
      tangentEnd: Vector
    }>
    dragTangent: Vector | null
    oppositeDragTangent?: Vector | null
    closingToFirst: boolean
    pendingClose?: boolean
    cursorX?: number
    cursorY?: number
  } | null
  pencilState?: PencilState | null
  nodeEditState?: {
    nodeId: string
    vertices: VectorVertex[]
    segments: Array<{
      start: number
      end: number
      tangentStart: Vector
      tangentEnd: Vector
    }>
    regions: VectorRegion[]
    selectedVertexIndices: Set<number>
    selectedSegmentIndices?: Set<number>
    selectedHandles?: Set<number>
    hoveredHandleInfo?: { segmentIndex: number; tangentField: 'tangentStart' | 'tangentEnd' } | null
    /** The region under the pointer, hatched as in Figma. */
    hoveredRegion?: number | null
    /** Regions picked by clicking inside them, hatched while selected. */
    selectedRegions?: Set<number>
  } | null
  presenceCursors?: PresenceCursor[]
  mirrorPresencePointers?: boolean
  designIssues?: DesignIssueOverlay | null
  codeFocusNodeId?: string | null
}

export interface SubtreePictureCacheEntry {
  picture: SkPicture
  pageId: string | null
  sceneVersion: number
  positionPreviewVersion: number
  fontGeneration: number
}

export interface PendingFontNode {
  node: SceneNode
  keys: Set<string>
}

export type FontResolutionListener = (
  snapshot: FontResolutionSnapshot,
  nodeIds: readonly string[]
) => void
