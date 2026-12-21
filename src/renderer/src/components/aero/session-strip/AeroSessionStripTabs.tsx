import { memo } from 'react'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { AgentStateDot } from '@/components/agent/status/AgentStateDot'
import { cn } from '@/lib/class-names'
import {
  dashboardCardDisplayState,
  type DashboardCard
} from '../../../../../shared/agent-status/presentation/dashboard-snapshot'

/** Stable order: by project, then by when each agent started, so tabs don't jump as states change. */
export function aeroSessionStripOrder(cards: readonly DashboardCard[]): DashboardCard[] {
  return cards
    .filter((card) => !card.parentPaneKey)
    .sort(
      (a, b) =>
        a.repoName.localeCompare(b.repoName) ||
        a.startedAt - b.startedAt ||
        a.paneKey.localeCompare(b.paneKey)
    )
}

const AeroSessionTab = memo(function AeroSessionTab({
  card,
  active,
  onOpen
}: {
  card: DashboardCard
  active: boolean
  onOpen: (card: DashboardCard) => void
}): React.JSX.Element {
  const displayState = dashboardCardDisplayState(card)
  const state = displayState === 'idle' && card.dotState === 'done' ? 'done' : displayState
  const needsYou = card.bucket === 'attention'
  const name = card.conversationName ?? card.worktreeName
  return (
    <button
      type="button"
      title={`${card.repoName} · ${name}`}
      onClick={() => onOpen(card)}
      className={cn(
        'flex h-6 max-w-56 min-w-0 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        active
          ? 'border-border bg-accent text-foreground'
          : needsYou
            ? 'border-agent-question/40 bg-agent-question/[0.06] text-foreground hover:bg-agent-question/10'
            : 'border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground'
      )}
    >
      <span className="inline-flex shrink-0">
        <AgentTypeIcon agentType={card.agentType} size={12} />
      </span>
      <span className="shrink-0 text-muted-foreground">{card.repoName}</span>
      <span className="truncate">{name}</span>
      <AgentStateDot state={state} unread={card.unseen} className="shrink-0" />
    </button>
  )
})

/** AeroFortress's session strip: every agent of every project in one row of tabs. */
export function AeroSessionStripTabs({
  cards,
  activePaneTab,
  onOpen
}: {
  cards: readonly DashboardCard[]
  /** `${worktreeId}:${tabId}` of the tab on screen. */
  activePaneTab: string | null
  onOpen: (card: DashboardCard) => void
}): React.JSX.Element | null {
  const ordered = aeroSessionStripOrder(cards)
  if (ordered.length === 0) {
    return null
  }
  return (
    <div
      data-aero-session-strip=""
      className="flex max-h-14 shrink-0 flex-wrap items-center gap-1 scrollbar-sleek overflow-y-auto border-b border-border/60 px-2 py-1"
    >
      {ordered.map((card) => (
        <AeroSessionTab
          key={card.paneKey}
          card={card}
          active={activePaneTab === `${card.worktreeId}:${card.tabId}`}
          onOpen={onOpen}
        />
      ))}
    </div>
  )
}
