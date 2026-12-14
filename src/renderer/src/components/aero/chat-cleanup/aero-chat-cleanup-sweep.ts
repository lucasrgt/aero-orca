import { useAppStore } from '@/store'
import {
  clearCompletedActivity,
  isClearableActivityThread
} from '../../activity/thread-list/activity-clear-completed'
import {
  getActivityThreadInputs,
  readActivityThreadSnapshot,
  subscribeActivityThreads
} from '../../activity/threads/activity-thread-projection'
import type { AgentPaneThread } from '../../activity/threads/activity-thread-types'
import {
  selectAeroChatsToClear,
  type AeroChatCleanupCandidate,
  type AeroChatCleanupSettings
} from '../../../../../shared/aero/aero-chat-cleanup'

function toCandidate(
  thread: AgentPaneThread,
  focus: { worktreeId: string | null; tabId: string | null }
): AeroChatCleanupCandidate {
  return {
    paneKey: thread.paneKey,
    clearable: isClearableActivityThread(thread),
    latestTimestamp: thread.latestTimestamp,
    unread: thread.unread,
    pinned: thread.worktree.isPinned === true,
    focused: thread.worktree.id === focus.worktreeId && thread.tab.id === focus.tabId
  }
}

/** The window's Activity threads as they are now; attached only for the read, the projection frees itself after. */
function readThreads(): readonly AgentPaneThread[] {
  const detach = subscribeActivityThreads('all', () => {})
  try {
    return readActivityThreadSnapshot('all', getActivityThreadInputs('all')).allThreads
  } finally {
    detach()
  }
}

/**
 * One sweep: clears the idle finished chats from the Activity list with the same action as Clear completed,
 * so every clear is undoable and a chat returns on its next activity. Never deletes anything and never
 * spends a provider turn. Returns how many chats were cleared.
 */
export function runAeroChatCleanup(settings: AeroChatCleanupSettings, now = Date.now()): number {
  const state = useAppStore.getState()
  // Unhydrated cleared marks are empty, and clearing would persist over the saved ones.
  if (!settings.enabled || !state.persistedUIReady) {
    return 0
  }
  const focus = { worktreeId: state.activeWorktreeId, tabId: state.activeTabId }
  const threads = readThreads()
  const candidates = threads.map((thread) => toCandidate(thread, focus))
  const chosen = new Set(selectAeroChatsToClear(candidates, settings, now))
  if (chosen.size === 0) {
    return 0
  }
  const toClear = threads.filter((thread) => chosen.has(thread.paneKey))
  return clearCompletedActivity(toClear) ? toClear.length : 0
}
