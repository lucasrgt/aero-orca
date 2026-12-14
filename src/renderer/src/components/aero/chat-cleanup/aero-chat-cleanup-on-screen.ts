import {
  resolveAutoAckTabTargets,
  type AutoAckTargetState
} from '@/attention/agent-auto-ack-targets'

export type AeroChatCleanupScreenState = AutoAckTargetState & {
  /** The active workspace's terminal tab; only terminals ever land here. */
  activeTabId: string | null
}

/**
 * Every tab id a chat could be shown under right now. A native chat's id never reaches `activeTabId`, so the
 * active workspace's group selections (and the visible split targets) count too, whichever page is open: a
 * chat the user may be reading is never cleared.
 */
export function collectAeroOnScreenTabIds(state: AeroChatCleanupScreenState): Set<string> {
  const ids = new Set<string>()
  if (state.activeTabId) {
    ids.add(state.activeTabId)
  }
  for (const target of resolveAutoAckTabTargets(state)) {
    ids.add(target.tabId)
  }
  const worktreeId = state.activeWorktreeId
  if (worktreeId) {
    const tabs = state.unifiedTabsByWorktree[worktreeId] ?? []
    for (const group of state.groupsByWorktree[worktreeId] ?? []) {
      if (!group.activeTabId) {
        continue
      }
      ids.add(group.activeTabId)
      // A terminal's unified tab wraps its terminal tab id.
      const tab = tabs.find((candidate) => candidate.id === group.activeTabId)
      if (tab) {
        ids.add(tab.entityId)
      }
    }
  }
  return ids
}
