import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'
import {
  isClearableActivityThread,
  planClearCompletedActivity
} from '../../activity/thread-list/activity-clear-completed'
import { activityThreadStatusId } from '../../activity/threads/activity-thread-presentation'
import {
  getActivityThreadInputs,
  readActivityThreadSnapshot,
  subscribeActivityThreads
} from '../../activity/threads/activity-thread-projection'
import type { AgentPaneThread } from '../../activity/threads/activity-thread-types'
import {
  isAeroChatHeld,
  planAeroChatCleanupRestore,
  recordAeroChatCleanupSweep,
  selectAeroChatsToClear,
  type AeroChatCleanupCandidate,
  type AeroChatCleanupLastSweep,
  type AeroChatCleanupMemory,
  type AeroChatCleanupSettings
} from '../../../../../shared/aero/aero-chat-cleanup'
import { collectAeroOnScreenTabIds } from './aero-chat-cleanup-on-screen'
import {
  readAeroChatCleanupMemory,
  writeAeroChatCleanupMemory
} from './aero-chat-cleanup-settings-store'

function toCandidate(
  thread: AgentPaneThread,
  onScreenTabIds: ReadonlySet<string>,
  memory: AeroChatCleanupMemory
): AeroChatCleanupCandidate {
  return {
    paneKey: thread.paneKey,
    status: activityThreadStatusId(thread),
    live: thread.currentAgentState !== null,
    latestTimestamp: thread.latestTimestamp,
    unread: thread.unread,
    pinned: thread.worktree.isPinned === true || thread.tab.isPinned === true,
    focused: onScreenTabIds.has(thread.tab.id),
    heldByUser: isAeroChatHeld(memory, thread.paneKey, thread.latestTimestamp)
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

/** Puts back the chats the last sweep cleared and still owns; returns how many came back. */
export function restoreLastAeroChatCleanup(): number {
  const state = useAppStore.getState()
  const memory = readAeroChatCleanupMemory()
  const plan = planAeroChatCleanupRestore(memory, state.activityClearedAtByPaneKey)
  if (Object.keys(plan.restorePatch).length > 0) {
    state.applyActivityClearedAt(plan.restorePatch)
  }
  writeAeroChatCleanupMemory(plan.memory)
  return plan.restored
}

/**
 * One sweep: clears the idle done or failed chats from the Activity list with the same cutoff mark Clear
 * completed uses, so a chat returns on its next activity. The last sweep is remembered so Settings can restore
 * it later. Never deletes anything and never spends a provider turn. Returns how many chats were cleared.
 */
export function runAeroChatCleanup(settings: AeroChatCleanupSettings, now = Date.now()): number {
  const state = useAppStore.getState()
  // Unhydrated cleared marks are empty, and clearing would persist over the saved ones.
  if (!settings.enabled || !state.persistedUIReady) {
    return 0
  }
  const memory = readAeroChatCleanupMemory()
  const onScreenTabIds = collectAeroOnScreenTabIds(state)
  const threads = readThreads()
  const candidates = threads.map((thread) => toCandidate(thread, onScreenTabIds, memory))
  const chosen = new Set(selectAeroChatsToClear(candidates, settings, now))
  const toClear = threads.filter(
    (thread) => chosen.has(thread.paneKey) && isClearableActivityThread(thread)
  )
  if (toClear.length === 0) {
    return 0
  }
  const plan = planClearCompletedActivity(toClear, state, now)
  state.applyActivityClearedAt(plan.cutoffPatch)
  const sweep: AeroChatCleanupLastSweep = {
    at: now,
    cutoffs: {},
    previous: plan.restorePatch,
    latest: {}
  }
  for (const thread of toClear) {
    const cutoff = plan.cutoffPatch[thread.paneKey]
    if (typeof cutoff === 'number') {
      sweep.cutoffs[thread.paneKey] = cutoff
      sweep.latest[thread.paneKey] = thread.latestTimestamp
    }
  }
  writeAeroChatCleanupMemory(recordAeroChatCleanupSweep(memory, sweep))
  toast(
    translate('aero.chatCleanup.cleared', 'Cleared {{count}} idle chats', {
      count: toClear.length,
      defaultValue_one: 'Cleared {{count}} idle chat'
    }),
    {
      action: {
        label: translate('aero.chatCleanup.undo', 'Undo'),
        onClick: () => {
          restoreLastAeroChatCleanup()
        }
      }
    }
  )
  return toClear.length
}
