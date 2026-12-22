import { memo } from 'react'
import { Pin } from 'lucide-react'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { AgentStateDot } from '@/components/agent/status/AgentStateDot'
import { CollapsedSidebarHeaderSpacer } from '@/app-shell/chrome/CollapsedSidebarHeaderSpacer'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import { dashboardCardDisplayState } from '../../../../../shared/agent-status/presentation/dashboard-snapshot'
import { AeroKeepInStripMenuItem } from './AeroKeepInStripMenuItem'
import type { AeroStripCard } from './aero-session-strip-cards'

const AeroSessionTab = memo(function AeroSessionTab({
  card,
  kept,
  active,
  onOpen
}: {
  card: AeroStripCard
  kept: boolean
  active: boolean
  onOpen: (card: AeroStripCard) => void
}): React.JSX.Element {
  const displayState = dashboardCardDisplayState(card)
  const state = displayState === 'idle' && card.dotState === 'done' ? 'done' : displayState
  const needsYou = card.bucket === 'attention'
  const name = card.conversationName ?? card.worktreeName
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button
          type="button"
          title={`${card.repoName} · ${name}`}
          onClick={() => onOpen(card)}
          className={cn(
            'flex h-pill max-w-56 min-w-0 shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors [-webkit-app-region:no-drag] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            active
              ? 'border-transparent bg-pill-active-bg text-foreground'
              : needsYou
                ? 'border-agent-question/40 bg-agent-question/[0.06] text-foreground hover:bg-agent-question/10'
                : 'border-transparent text-muted-foreground hover:bg-pill-hover-bg hover:text-foreground'
          )}
        >
          <span className="inline-flex shrink-0">
            <AgentTypeIcon agentType={card.agentType} size={12} />
          </span>
          <span className="shrink-0 text-muted-foreground">{card.repoName}</span>
          <span className="truncate">{name}</span>
          {kept ? <Pin aria-hidden className="size-3 shrink-0 text-muted-foreground" /> : null}
          <AgentStateDot state={state} unread={card.unseen} className="shrink-0" />
        </button>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <AeroKeepInStripMenuItem paneKey={card.paneKey} />
      </ContextMenuContent>
    </ContextMenu>
  )
})

/** AeroFortress's session strip: agents of every project in one titlebar-height row. It keeps
 *  its height with no agents, so panes below never resize as agents come and go. */
export function AeroSessionStripTabs({
  cards,
  kept,
  focusedPaneKey,
  onOpen
}: {
  cards: readonly AeroStripCard[]
  kept: ReadonlySet<string>
  focusedPaneKey: string | null
  onOpen: (card: AeroStripCard) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      data-aero-session-strip=""
      className="flex h-(--app-header-height) shrink-0 items-center border-b border-sidebar-border [-webkit-app-region:drag]"
    >
      <CollapsedSidebarHeaderSpacer />
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto px-2 scrollbar-none">
        {cards.length === 0 ? (
          <span className="px-2 text-xs text-muted-foreground">
            {t('aero.sessionStrip.empty', 'No agents running')}
          </span>
        ) : null}
        {cards.map((card) => (
          <AeroSessionTab
            key={card.paneKey}
            card={card}
            kept={kept.has(card.paneKey)}
            active={card.paneKey === focusedPaneKey}
            onOpen={onOpen}
          />
        ))}
      </div>
      <div className="window-controls-titlebar-spacer" />
    </div>
  )
}
