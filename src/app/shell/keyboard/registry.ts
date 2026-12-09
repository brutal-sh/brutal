import { useEventListener } from '@vueuse/core'
import { createKeybindingsHandler } from 'tinykeys'
import type { KeyBindingMap } from 'tinykeys'

import { isCanvasTextInput } from '@open-pencil/vue/canvas/text-edit'
import { setTextAlignment } from '@open-pencil/vue/controls/typography'
import {
  editorCommandMetadata,
  shortcutPlatform,
  type EditorCommandId
} from '@open-pencil/vue/editor/commands'

import { isCloudBinding, openVersionDialog } from '@/app/cloud/integration'
import { useComments } from '@/app/comments/use'
import { stepCanvasZoom } from '@/app/editor/canvas/zoom'
import {
  copySelectionProperties,
  pasteClipboardProperties
} from '@/app/editor/clipboard/properties'
import { canSampleScreenColor } from '@/app/editor/color-sampling'
import { createCopyScreenColor } from '@/app/editor/color-sampling/copy'
import { requestRenameSelection } from '@/app/editor/selection/rename-dialog'
import { TOOL_SHORTCUTS } from '@/app/editor/session'
import { openSettingsDialog } from '@/app/settings/dialog'
import { setSnappingPreference } from '@/app/settings/preferences/apply'
import {
  isControlActivation,
  isEditing,
  isToggleInput,
  overlayHandlesKeyboard
} from '@/app/shell/keyboard/focus'
import { shortcutEvent } from '@/app/shell/keyboard/layout'
import { bindSpaceHandTool } from '@/app/shell/keyboard/space-tool'
import type {
  KeyboardShortcutOptions,
  KeyboardShortcutRunOptions
} from '@/app/shell/keyboard/types'
import { createSaveMenuActions } from '@/app/shell/menu/save-actions'
import { appMenuTinykeysShortcut } from '@/app/shell/menu/shortcut'
import { IS_TAURI } from '@/constants'

type ShortcutAction = (options: KeyboardShortcutRunOptions) => void

type ShortcutDefinition = {
  id: string
  keys: string | string[]
  run: ShortcutAction
  shouldPreventDefault?: (event: KeyboardEvent) => boolean
  global?: boolean
  canvasText?: boolean
  /** Whether the shortcut also works while a canvas previews. */
  preview?: boolean
}

function commandShortcut(
  command: EditorCommandId,
  keys = editorCommandMetadata(command).keybinding
): ShortcutDefinition | null {
  return keys ? { id: command, keys, run: ({ runCommand }) => runCommand(command) } : null
}

function commandShortcuts(...commands: EditorCommandId[]): ShortcutDefinition[] {
  return commands.flatMap((command) => {
    const shortcut = commandShortcut(command)
    // Pen's desktop document shortcuts own Cmd/Ctrl+1 and +2; Shift+1/+2 still zoom.
    if (IS_TAURI && shortcut && (command === 'view.zoomFit' || command === 'view.zoomSelection')) {
      shortcut.keys = [shortcut.keys].flat().filter((key) => !key.startsWith('$mod+'))
    }
    return shortcut ? [shortcut] : []
  })
}

function zoomAtViewportCenter(direction: 'in' | 'out'): ShortcutAction {
  return ({ store }) => stepCanvasZoom(store, direction)
}

function opacityBindings(): ShortcutDefinition[] {
  return ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => ({
    id: `selection-opacity-${digit}`,
    keys: digit,
    run: ({ keyEvent, actions }) => {
      if (keyEvent.metaKey || keyEvent.ctrlKey || keyEvent.altKey || keyEvent.shiftKey) return
      actions.opacityDigit(digit)
    },
    shouldPreventDefault: (event) =>
      !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
  }))
}

/**
 * Tab steps through sibling layers only while nothing on the page holds focus, so it still
 * moves focus through the panels' controls.
 */
function isCanvasFocus(event: KeyboardEvent) {
  return event.target === document.body || event.target instanceof HTMLCanvasElement
}

function siblingShortcut(
  command: 'selection.selectNextSibling' | 'selection.selectPreviousSibling'
): ShortcutDefinition {
  return {
    id: command,
    keys: editorCommandMetadata(command).keybinding ?? [],
    run: ({ keyEvent, runCommand }) => {
      if (isCanvasFocus(keyEvent)) runCommand(command)
    },
    shouldPreventDefault: isCanvasFocus
  }
}

const macTextAlignmentKeys = [
  ['KeyL', 'LEFT'],
  ['KeyT', 'CENTER'],
  ['KeyR', 'RIGHT']
] as const

/**
 * Other shortcuts wait for open popovers to close, but undo and redo work while a fill, stroke,
 * or colour picker is open. Canvas text uses editor history; ordinary fields keep their own.
 */
function shouldIgnoreShortcut(
  event: KeyboardEvent,
  options: KeyboardShortcutOptions,
  history: boolean,
  allowCanvasText: boolean,
  save: boolean
) {
  if (
    event.isComposing ||
    // The scrubbing field cancels on document capture, after this window listener.
    (event.code === 'Escape' && document.querySelector('[data-scrubbing]') !== null) ||
    isControlActivation(event) ||
    overlayHandlesKeyboard(event, history)
  )
    return true
  if (save)
    return event
      .composedPath()
      .some(
        (target) => target instanceof Element && target.hasAttribute('data-editor-input-surface')
      )
  const canvasText = (history || allowCanvasText) && isCanvasTextInput(document.activeElement)
  const acceptsInput = canvasText || (history && isToggleInput(event.target))
  return (
    (!acceptsInput && (isEditing(event) || options.inputFocused.value)) ||
    (!history &&
      !canvasText &&
      options.store.state.editingTextId !== null &&
      event.code !== 'Escape') ||
    !!options.store.state.numberFieldFocused
  )
}

function bindShortcut(
  bindings: KeyBindingMap,
  keys: string | string[],
  run: (event: KeyboardEvent) => void
) {
  for (const key of Array.isArray(keys) ? keys : [keys]) bindings[key] = run
}

function bindToolShortcuts(bindings: KeyBindingMap, options: KeyboardShortcutRunOptions) {
  for (const [code, tool] of Object.entries(TOOL_SHORTCUTS)) {
    if (!tool) continue
    bindings[code] = (event: KeyboardEvent) => {
      event.preventDefault()
      options.spaceTool.resetToolBeforeSpace()
      options.store.setNodeEditCutMode(false)
      options.store.setTool(tool)
    }
  }
}

export function registerKeyboardShortcuts(options: KeyboardShortcutOptions) {
  const saves = createSaveMenuActions(options.store)
  const spaceTool = bindSpaceHandTool(options.inputFocused, options.store)
  const copyScreenColor = createCopyScreenColor()
  const runOptions = (event: KeyboardEvent): KeyboardShortcutRunOptions => ({
    ...options,
    keyEvent: event,
    spaceTool
  })

  const shortcuts: ShortcutDefinition[] = [
    ...commandShortcuts(
      'selection.createComponent',
      'selection.detachInstance',
      'selection.createComponentSet',
      'selection.toggleMask',
      'selection.toggleVisibility',
      'selection.toggleLock',
      'selection.flipHorizontal',
      'selection.flipVertical',
      'selection.tidyUp',
      'selection.distributeHorizontal',
      'selection.distributeVertical'
    ),
    ...(shortcutPlatform() === 'mac'
      ? macTextAlignmentKeys.map(([key, alignment]): ShortcutDefinition => ({
          id: `text-align-${alignment.toLowerCase()}`,
          keys: `Meta+Alt+${key}`,
          canvasText: true,
          run: ({ store }) => setTextAlignment(store, alignment)
        }))
      : []),
    {
      id: 'copy-properties',
      keys: '$mod+Alt+KeyC',
      run: ({ store }) => void copySelectionProperties(store)
    },
    {
      id: 'copy-screen-color',
      keys: 'KeyI',
      run: ({ keyEvent, store }) => {
        if (!keyEvent.repeat && store.state.selectedIds.size === 0 && canSampleScreenColor()) {
          void copyScreenColor()
        }
      }
    },
    {
      id: 'paste-properties',
      keys: '$mod+Alt+KeyV',
      run: ({ store }) => void pasteClipboardProperties(store)
    },
    {
      id: 'export-selection-png',
      keys: appMenuTinykeysShortcut('export-selection') ?? '$mod+Shift+KeyE',
      run: ({ actions }) => actions.exportSelectionPNG()
    },
    {
      id: 'save-as',
      keys: appMenuTinykeysShortcut('save-as') ?? '$mod+Shift+KeyS',
      run: saves['save-as']
    },
    {
      id: 'save-version',
      keys: appMenuTinykeysShortcut('save-version') ?? '$mod+Alt+KeyS',
      run: ({ store }) => {
        if (isCloudBinding(store.getStorageBinding())) openVersionDialog(store)
      }
    },
    ...commandShortcuts('selection.ungroup', 'edit.redo'),
    {
      id: 'toggle-preview',
      keys: appMenuTinykeysShortcut('toggle-preview') ?? '$mod+Alt+Enter',
      run: ({ actions }) => actions.togglePlay(),
      preview: true
    },
    {
      id: 'toggle-rulers',
      keys: 'Shift+KeyR',
      run: ({ store }) => {
        store.state.showRulers = !store.state.showRulers
        store.requestRepaint()
      }
    },
    {
      id: 'toggle-multiplayer-cursors',
      keys: '$mod+Alt+Backslash',
      run: ({ store }) => {
        store.state.showRemoteCursors = !store.state.showRemoteCursors
        store.requestRepaint()
      }
    },
    // Figma's keys, matched by key position since Shift turns ' into ".
    {
      id: 'toggle-pixel-grid',
      keys: 'Shift+Quote',
      run: ({ store }) => {
        store.state.showPixelGrid = store.state.showPixelGrid === false
        store.requestRepaint()
      }
    },
    {
      id: 'toggle-pixel-grid-snap',
      keys: '$mod+Shift+Quote',
      run: ({ store }) =>
        setSnappingPreference('pixelGrid', !store.state.snappingPreferences.pixelGrid)
    },
    {
      id: 'toggle-ui',
      keys: appMenuTinykeysShortcut('toggle-ui') ?? '$mod+Backslash',
      run: ({ actions }) => actions.toggleUI()
    },
    {
      id: 'toggle-ai',
      keys: '$mod+KeyJ',
      run: ({ actions, keyEvent, store }) => {
        if (store.state.nodeEditState && isCanvasFocus(keyEvent)) {
          store.nodeEditJoinSelectedEndpoints()
        } else {
          actions.toggleAI()
        }
      }
    },
    {
      id: 'toggle-comments',
      keys: appMenuTinykeysShortcut('view-comments') ?? 'Shift+KeyC',
      run: () => useComments().toggleOnCanvas()
    },
    {
      id: 'open-settings',
      keys: appMenuTinykeysShortcut('settings') ?? '$mod+Comma',
      run: () => openSettingsDialog(),
      global: true
    },
    {
      id: 'zoom-in',
      keys: [appMenuTinykeysShortcut('zoom-in') ?? '$mod+Equal', '$mod+Shift+Equal'],
      run: zoomAtViewportCenter('in'),
      global: true
    },
    {
      id: 'zoom-out',
      keys: appMenuTinykeysShortcut('zoom-out') ?? '$mod+Minus',
      run: zoomAtViewportCenter('out'),
      global: true
    },
    {
      id: 'zoom-in-unmodified',
      keys: 'Shift+Equal',
      run: zoomAtViewportCenter('in')
    },
    {
      id: 'zoom-out-unmodified',
      keys: 'Minus',
      run: zoomAtViewportCenter('out')
    },
    {
      id: 'close-tab',
      keys: appMenuTinykeysShortcut('close') ?? '$mod+KeyW',
      run: ({ closeActiveTab }) => closeActiveTab()
    },
    {
      id: 'new-design',
      keys: appMenuTinykeysShortcut('new') ?? '$mod+KeyN',
      run: ({ createTab }) => createTab()
    },
    { id: 'show-home', keys: '$mod+KeyT', run: ({ showHome }) => showHome() },
    {
      id: 'next-tab',
      keys: 'Control+Tab',
      run: ({ switchAdjacentTab }) => switchAdjacentTab(1),
      global: true
    },
    {
      id: 'previous-tab',
      keys: 'Control+Shift+Tab',
      run: ({ switchAdjacentTab }) => switchAdjacentTab(-1),
      global: true
    },
    ...(IS_TAURI
      ? Array.from({ length: 9 }, (_, index) => ({
          id: `show-document-tab-${index + 1}`,
          keys: `$mod+Digit${index + 1}`,
          run: ({ selectDocumentTab }: KeyboardShortcutRunOptions) =>
            selectDocumentTab(index === 8 ? 'last' : index),
          global: true
        }))
      : []),
    {
      id: 'rename-selection',
      keys: appMenuTinykeysShortcut('selection.rename') ?? '$mod+KeyR',
      run: ({ store }) => requestRenameSelection(store)
    },
    ...commandShortcuts(
      'edit.undo',
      'view.zoom100',
      'view.zoomFit',
      'view.zoomSelection',
      'view.zoomNextFrame',
      'view.zoomPreviousFrame',
      'view.nextPage',
      'view.previousPage',
      'selection.selectParent',
      'selection.duplicate',
      'selection.selectAll',
      'selection.selectInverse'
    ),
    {
      id: 'save',
      keys: appMenuTinykeysShortcut('save') ?? '$mod+KeyS',
      run: saves.save
    },
    {
      id: 'open-file',
      keys: appMenuTinykeysShortcut('open') ?? '$mod+KeyO',
      run: ({ openFileDialog }) => openFileDialog()
    },
    ...commandShortcuts('selection.group'),
    {
      id: 'toggle-auto-layout',
      keys: 'Shift+KeyA',
      run: ({ actions }) => actions.toggleAutoLayout()
    },
    ...commandShortcuts(
      'selection.bringForward',
      'selection.bringToFront',
      'selection.sendBackward',
      'selection.sendToBack'
    ),
    { id: 'delete-backspace', keys: 'Backspace', run: ({ actions }) => actions.smartDelete(false) },
    { id: 'delete', keys: 'Delete', run: ({ actions }) => actions.smartDelete(false) },
    { id: 'delete-alt', keys: 'Alt+Delete', run: ({ actions }) => actions.smartDelete(true) },
    {
      id: 'cut-path',
      keys: 'KeyX',
      run: ({ keyEvent, store }) => {
        if (!isCanvasFocus(keyEvent) || !store.state.nodeEditState || store.state.readOnly) return
        store.setTool('SELECT')
        store.setNodeEditCutMode(true)
      },
      shouldPreventDefault: isCanvasFocus
    },
    { id: 'enter', keys: 'Enter', run: ({ actions }) => actions.confirmOrEditSelection() },
    {
      id: 'escape',
      keys: 'Escape',
      run: ({ actions, keyEvent }) => {
        if (!keyEvent.repeat) actions.escapeOrDeselect()
      },
      preview: true
    },
    siblingShortcut('selection.selectNextSibling'),
    siblingShortcut('selection.selectPreviousSibling'),
    ...opacityBindings()
  ]

  const bindings: KeyBindingMap = {}
  const globalBindings: KeyBindingMap = {}
  /** Keys that keep working while a canvas previews; everything else would edit the design. */
  const previewKeys = new Set(
    shortcuts.filter((shortcut) => shortcut.preview).flatMap((shortcut) => [shortcut.keys].flat())
  )
  const saveKeys = new Set(
    shortcuts
      .filter(({ id }) => id === 'save' || id === 'save-as')
      .flatMap(({ keys }) => [keys].flat())
  )
  const historyKeys = new Set(
    shortcuts
      .filter((shortcut) => shortcut.id === 'edit.undo' || shortcut.id === 'edit.redo')
      .flatMap((shortcut) => [shortcut.keys].flat())
  )
  const canvasTextKeys = new Set(
    shortcuts
      .filter((shortcut) => shortcut.canvasText)
      .flatMap((shortcut) => [shortcut.keys].flat())
  )
  bindToolShortcuts(bindings, runOptions(new KeyboardEvent('keydown')))

  for (const shortcut of shortcuts) {
    bindShortcut(shortcut.global ? globalBindings : bindings, shortcut.keys, (event) => {
      shortcut.run(runOptions(event))
      if (shortcut.shouldPreventDefault?.(event) ?? true) event.preventDefault()
    })
  }

  const editorHandler = createKeybindingsHandler(
    Object.fromEntries(
      Object.entries(bindings).map(([keys, handler]) => [
        keys,
        (event: KeyboardEvent) => {
          if (
            shouldIgnoreShortcut(
              event,
              options,
              historyKeys.has(keys),
              canvasTextKeys.has(keys),
              saveKeys.has(keys)
            )
          )
            return
          if (options.store.state.play && !previewKeys.has(keys)) return
          handler(event)
        }
      ])
    )
  )
  const globalHandler = createKeybindingsHandler(globalBindings)

  useEventListener(window, 'keydown', (event) => editorHandler(shortcutEvent(event)), {
    capture: true
  })
  useEventListener(window, 'keydown', (event) => globalHandler(shortcutEvent(event)), {
    capture: true
  })
}
