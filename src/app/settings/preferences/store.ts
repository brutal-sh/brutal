import { useLocalStorage } from '@vueuse/core'

import type { SnappingPreferences } from '@open-pencil/core'

import type { ToolbarLayout } from '@/app/editor/toolbar/layout'
import type { AccentPreference } from '@/app/shell/accent/schema'

import {
  DEFAULT_APP_PREFERENCES,
  parseAppPreferences,
  type AppPreferences,
  type AnimationPreference,
  type PointerStyle,
  type AISetupState,
  type SharingPreferences,
  type CanvasRenderingMode,
  type DesignCheckPreferences,
  type CommentPreferences
} from './schema'

export * from './schema'

const STORAGE_KEY = 'open-pencil:preferences:v1'

export const appPreferences = useLocalStorage<AppPreferences>(
  STORAGE_KEY,
  structuredClone(DEFAULT_APP_PREFERENCES),
  { mergeDefaults: (storageValue) => parseAppPreferences(storageValue) }
)

export function updateAnimationPreference(animations: AnimationPreference): void {
  appPreferences.value = {
    ...appPreferences.value,
    appearance: { ...appPreferences.value.appearance, animations }
  }
}

export function updatePointerStyle(pointer: PointerStyle): void {
  appPreferences.value = {
    ...appPreferences.value,
    appearance: { ...appPreferences.value.appearance, pointer }
  }
}

export function updateBrowserPreferences(changes: Partial<AppPreferences['browser']>): void {
  appPreferences.value = {
    ...appPreferences.value,
    browser: { ...appPreferences.value.browser, ...changes }
  }
}

export function setShowUpdateWindow(showWindow: boolean): void {
  appPreferences.value = { ...appPreferences.value, updates: { showWindow } }
}

export function setShowHomeComposer(showComposer: boolean): void {
  appPreferences.value = { ...appPreferences.value, home: { showComposer } }
}

export function updateAccentPreference(accent: AccentPreference): void {
  appPreferences.value = {
    ...appPreferences.value,
    appearance: { ...appPreferences.value.appearance, accent }
  }
}

export function updateRecoveryEnabled(enabled: boolean): void {
  const preferences = structuredClone(appPreferences.value)
  preferences.recovery.enabled = enabled
  appPreferences.value = preferences
}

export function updateAISetupState(aiSetup: AISetupState): void {
  appPreferences.value = { ...appPreferences.value, onboarding: { aiSetup } }
}

export function updateSharingPreferences(changes: Partial<SharingPreferences>): void {
  appPreferences.value = {
    ...appPreferences.value,
    sharing: { ...appPreferences.value.sharing, ...changes }
  }
}

export function updateCanvasRenderingMode(canvasMode: CanvasRenderingMode): void {
  appPreferences.value = {
    ...appPreferences.value,
    rendering: { canvasMode }
  }
}

export function updateNavigationPreferences(changes: Partial<AppPreferences['navigation']>): void {
  appPreferences.value = {
    ...appPreferences.value,
    navigation: { ...appPreferences.value.navigation, ...changes }
  }
}

export function updateSnappingPreferences(changes: Partial<SnappingPreferences>): void {
  appPreferences.value = {
    ...appPreferences.value,
    editing: {
      ...appPreferences.value.editing,
      snapping: {
        ...appPreferences.value.editing.snapping,
        ...changes
      }
    }
  }
}

export function updateDesignCheckPreferences(changes: Partial<DesignCheckPreferences>): void {
  appPreferences.value = {
    ...appPreferences.value,
    designCheck: { ...appPreferences.value.designCheck, ...changes }
  }
}

export function updateCommentPreferences(changes: Partial<CommentPreferences>): void {
  appPreferences.value = {
    ...appPreferences.value,
    comments: { ...appPreferences.value.comments, ...changes }
  }
}

export function updateToolbarLayout(toolbar: ToolbarLayout): void {
  appPreferences.value = { ...appPreferences.value, toolbar }
}
