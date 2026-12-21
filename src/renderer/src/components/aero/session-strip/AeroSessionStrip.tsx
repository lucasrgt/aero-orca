import { useCallback, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { revealDashboardAgent } from '@/components/dashboard/navigation/reveal-dashboard-agent'
import { getFocusedAgentPaneKeyForWorktree } from '@/components/sidebar/workspace-card/activity/focused-agent-row-highlight'
import { isMainWindow } from '@/lib/workspace/ownership/window-ownership-identity'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { AeroSessionStripTabs, type AeroStripCard } from './AeroSessionStripTabs'
import { useAeroSessionStripCards } from './use-aero-session-strip-cards'
import {
  readAeroSessionStripEnabled,
  subscribeAeroSessionStrip
} from './aero-session-strip-setting'

function LiveAeroSessionStrip(): React.JSX.Element {
  const cards = useAeroSessionStripCards()
  const worktreeId = useAppStoreKey('activeWorktreeId')
  // The sidebar's own rule: the focused leaf of the active tab, chat panes included.
  const focusedPaneKey = useAppStore((state) =>
    worktreeId ? getFocusedAgentPaneKeyForWorktree(state, worktreeId) : null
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
  return <AeroSessionStripTabs cards={cards} focusedPaneKey={focusedPaneKey} onOpen={open} />
}

/** The main desktop window's strip; off in Settings > General, which also stops its snapshot. */
export function AeroSessionStrip(): React.JSX.Element | null {
  const enabled = useSyncExternalStore(subscribeAeroSessionStrip, readAeroSessionStripEnabled)
  return enabled && isMainWindow() && !isWebClientLocation() ? <LiveAeroSessionStrip /> : null
}
