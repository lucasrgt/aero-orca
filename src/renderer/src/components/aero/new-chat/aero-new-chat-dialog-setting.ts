import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import type { ComposerModalData } from '../../new-workspace/composer/composer-modal-data'

const KEY = 'aero.newChatDialog.v1'
const listeners = new Set<() => void>()
// Holds the choice when storage refuses it, so the switch still works this session.
let unsaved: boolean | null = null

export function readAeroNewChatDialogShown(): boolean {
  if (unsaved !== null) {
    return unsaved
  }
  try {
    return localStorage.getItem(KEY) === 'on'
  } catch {
    return false
  }
}

export function setAeroNewChatDialogShown(shown: boolean): void {
  try {
    localStorage.setItem(KEY, shown ? 'on' : 'off')
    unsaved = null
  } catch {
    unsaved = shown
  }
  for (const listener of listeners) {
    listener()
  }
}

export function subscribeAeroNewChatDialog(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent): void => {
    if (event.key === KEY) {
      listener()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

/** A plain create has nothing to ask; one that carries a task, name, branch, VM or tour keeps the dialog. */
export function aeroCreatesWithoutDialog(data: ComposerModalData): boolean {
  return (
    // The browser client has no switch for this, so it keeps the dialog.
    !isWebClientLocation() &&
    !readAeroNewChatDialogShown() &&
    !data.aeroShowDialog &&
    !data.recovery &&
    !data.reopened &&
    !data.resumed &&
    !data.initialPrompt &&
    !data.initialNote &&
    !data.directSetup &&
    data.prefilledName === undefined &&
    !data.linkedWorkItem &&
    !data.initialGitHubWorkItem &&
    !data.initialEphemeralVmRecipeId &&
    !data.initialBaseBranch &&
    !data.enableIssueAutomation &&
    !data.contextualTourSource &&
    !data.setupGuideTourRequestId &&
    data.telemetrySource !== 'onboarding'
  )
}

/** Shift-clicking a create button asks for the dialog. */
export function withAeroDialogRequest<T extends Record<string, unknown>>(data: T): T {
  const event = window.event
  return event instanceof MouseEvent && event.shiftKey ? { ...data, aeroShowDialog: true } : data
}
