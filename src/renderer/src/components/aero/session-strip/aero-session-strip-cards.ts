import type { DashboardCard } from '../../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { ActiveDashboardWorkspace } from '@/store/slices/agent-status/projection/dashboard-snapshot-workspaces'
import {
  structuredChatTabBySessionId,
  structuredChatWorkspacesBySessionId
} from '@/lib/agent-session/tab-identity/structured-chat-tab-index'
import {
  projectedStructuredChatTabName,
  type StructuredChatTabNames
} from '@/runtime/native-chat/naming/structured-chat-tab-name'
import type { AppState } from '@/store/types'
import { chatPaneKeySessionId } from '../../../../../shared/agent-session/view/chat-pane-address'

export type AeroStripCard = Pick<
  DashboardCard,
  | 'paneKey'
  | 'agentType'
  | 'bucket'
  | 'dotState'
  | 'workingMode'
  | 'verdict'
  | 'unseen'
  | 'repoId'
  | 'repoName'
  | 'worktreeId'
  | 'worktreeName'
  | 'conversationName'
  | 'tabId'
  | 'leafId'
  | 'executionHostId'
  | 'startedAt'
>

export function aeroStripCard(card: DashboardCard): AeroStripCard {
  return {
    paneKey: card.paneKey,
    agentType: card.agentType,
    bucket: card.bucket,
    dotState: card.dotState,
    workingMode: card.workingMode,
    verdict: card.verdict,
    unseen: card.unseen,
    repoId: card.repoId,
    repoName: card.repoName,
    worktreeId: card.worktreeId,
    worktreeName: card.worktreeName,
    conversationName: card.conversationName,
    tabId: card.tabId,
    leafId: card.leafId,
    executionHostId: card.executionHostId,
    startedAt: card.startedAt
  }
}

/** Idle cards for kept chats whose agent has no status row, such as one not started since launch. */
export function aeroKeptChatCards(
  tabs: AppState['unifiedTabsByWorktree'],
  workspacesById: ReadonlyMap<string, readonly ActiveDashboardWorkspace[]>,
  names: StructuredChatTabNames,
  kept: ReadonlySet<string>,
  listed: readonly AeroStripCard[]
): AeroStripCard[] {
  const missing = new Set(kept)
  for (const card of listed) {
    missing.delete(card.paneKey)
  }
  return [...missing].flatMap((paneKey) => {
    const sessionId = chatPaneKeySessionId(paneKey)
    const worktreeId = sessionId ? structuredChatWorkspacesBySessionId(tabs, sessionId)[0] : null
    const workspace = worktreeId ? workspacesById.get(worktreeId)?.[0] : undefined
    const tab =
      sessionId && worktreeId
        ? structuredChatTabBySessionId(tabs, worktreeId, sessionId)
        : undefined
    if (!worktreeId || !workspace || !tab) {
      return []
    }
    return [
      {
        paneKey,
        agentType: tab.agentSessionAgent ?? 'unknown',
        bucket: 'idle',
        dotState: 'idle',
        unseen: false,
        repoId: workspace.projectId,
        repoName: workspace.projectName,
        worktreeId,
        worktreeName: workspace.worktree.displayName,
        conversationName: projectedStructuredChatTabName(tab, names),
        tabId: tab.id,
        leafId: null,
        startedAt: tab.createdAt
      }
    ]
  })
}

/** Kept chats first, then by project and by when each agent started, so tabs don't jump as states change. */
export function aeroSessionStripOrder(
  cards: readonly AeroStripCard[],
  kept: ReadonlySet<string>
): AeroStripCard[] {
  return [...cards].sort(
    (a, b) =>
      Number(kept.has(b.paneKey)) - Number(kept.has(a.paneKey)) ||
      a.repoName.localeCompare(b.repoName) ||
      a.repoId.localeCompare(b.repoId) ||
      a.startedAt - b.startedAt ||
      a.paneKey.localeCompare(b.paneKey)
  )
}

/** What the strip lists: agents running, waiting for you or finished unread, the ones you keep, and
 *  the one on screen, so a tab does not vanish as you open it. */
export function isInAeroSessionStrip(
  card: AeroStripCard,
  shown: { kept: ReadonlySet<string>; focusedPaneKey: string | null; idle: boolean }
): boolean {
  return (
    shown.idle ||
    card.bucket === 'working' ||
    card.bucket === 'attention' ||
    (card.bucket === 'done' && card.unseen) ||
    shown.kept.has(card.paneKey) ||
    card.paneKey === shown.focusedPaneKey
  )
}
