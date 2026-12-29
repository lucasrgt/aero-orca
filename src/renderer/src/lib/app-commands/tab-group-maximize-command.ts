import { isEventTargetInsideFloatingWorkspacePanel } from '@/store/workspaces/floating/floating-workspace-terminal-actions'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { isModalBackdropShown } from '@/lib/overlay-interaction/visible-overlay'
import { isNativeChatPaneTarget } from '@/lib/text-input/focus/editable-target'
import { keybindingMatchesAction } from '../../../../shared/keybindings/matching'
import type { KeybindingActionId } from '../../../../shared/keybindings/types'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/workspace/identity/floating-workspace-id'
import { appStoreActions } from '../../store/actions'
import { useAppStore } from '../../store/index'
import { selectStartPageShown } from '../../store/slices/ui/start-page-state'

type Claim = (actionId: KeybindingActionId, run: () => void) => boolean

/** Entry for the app command map: acts on the visible workspace's split, never on a lone group. */
export function tabGroupMaximizeCommandEntry(
  state: { activeWorktreeId: string | null; workspaceChromeActive: boolean },
  floatingWorkspaceFocused: boolean,
  claim: Claim
): [KeybindingActionId, () => boolean] {
  return [
    'tabGroup.toggleMaximize',
    () => {
      if (!state.workspaceChromeActive || floatingWorkspaceFocused || !state.activeWorktreeId) {
        return false
      }
      const worktreeId = state.activeWorktreeId
      const store = useAppStore.getState()
      if (selectStartPageShown(store) || store.layoutByWorktree[worktreeId]?.type !== 'split') {
        return false
      }
      return claim('tabGroup.toggleMaximize', () =>
        appStoreActions.toggleTabGroupMaximize(worktreeId)
      )
    }
  ]
}

/** Lets Mod+Shift+Enter bound to tabGroup.toggleMaximize work inside a chat composer when no queued card steers. */
export function tryToggleTabGroupMaximizeFromChatComposer(
  event: Pick<
    KeyboardEvent,
    'altKey' | 'code' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey' | 'target'
  >
): boolean {
  if (!isNativeChatPaneTarget(event.target) || isModalBackdropShown()) {
    return false
  }
  const store = useAppStore.getState()
  const inFloatingPanel = isEventTargetInsideFloatingWorkspacePanel(event.target)
  const targetWorktreeId = inFloatingPanel ? FLOATING_TERMINAL_WORKTREE_ID : store.activeWorktreeId
  if (
    (!inFloatingPanel && selectStartPageShown(store)) ||
    !targetWorktreeId ||
    store.layoutByWorktree[targetWorktreeId]?.type !== 'split' ||
    !keybindingMatchesAction(
      'tabGroup.toggleMaximize',
      event,
      getShortcutPlatform(),
      store.keybindings
    )
  ) {
    return false
  }
  appStoreActions.toggleTabGroupMaximize(targetWorktreeId)
  return true
}
