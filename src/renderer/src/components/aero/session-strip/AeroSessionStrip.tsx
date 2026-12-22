import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { revealDashboardAgent } from '@/components/dashboard/navigation/reveal-dashboard-agent'
import { useFocusedAgentPaneKey } from '@/components/sidebar/workspace-card/activity/focused-agent-row-highlight'
import { isMainWindow } from '@/lib/workspace/ownership/window-ownership-identity'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { AeroSessionStripTabs } from './AeroSessionStripTabs'
import { isInAeroSessionStrip, type AeroStripCard } from './aero-session-strip-cards'
import { useAeroSessionStripCards } from './use-aero-session-strip-cards'
import {
  aeroSessionStripEnabled,
  aeroSessionStripKept,
  aeroSessionStripShowsIdle
} from './aero-session-strip-setting'

function LiveAeroSessionStrip(): React.JSX.Element {
  const cards = useAeroSessionStripCards()
  const worktreeId = useAppStoreKey('activeWorktreeId')
  // The sidebar's own rule: the focused leaf of the active tab, chat panes included.
  const focusedPaneKey = useFocusedAgentPaneKey(worktreeId ?? '')
  const kept = useSyncExternalStore(aeroSessionStripKept.subscribe, aeroSessionStripKept.read)
  const idle = useSyncExternalStore(
    aeroSessionStripShowsIdle.subscribe,
    aeroSessionStripShowsIdle.read
  )
  const shown = useMemo(
    () => cards.filter((card) => isInAeroSessionStrip(card, { kept, focusedPaneKey, idle })),
    [cards, kept, focusedPaneKey, idle]
  )
  const open = useCallback((card: AeroStripCard) => {
    revealDashboardAgent({
      repoId: card.repoId,
      worktreeId: card.worktreeId,
      tabId: card.tabId,
      leafId: card.leafId,
      ...(card.executionHostId ? { executionHostId: card.executionHostId } : {})
    })
  }, [])
  return (
    <AeroSessionStripTabs cards={shown} kept={kept} focusedPaneKey={focusedPaneKey} onOpen={open} />
  )
}

/** The main desktop window's strip; off in Settings > General, which also stops its snapshot. */
export function AeroSessionStrip(): React.JSX.Element | null {
  const enabled = useSyncExternalStore(
    aeroSessionStripEnabled.subscribe,
    aeroSessionStripEnabled.read
  )
  return enabled && isMainWindow() && !isWebClientLocation() ? <LiveAeroSessionStrip /> : null
}
