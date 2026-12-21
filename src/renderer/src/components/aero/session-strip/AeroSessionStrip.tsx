import { useCallback, useSyncExternalStore } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useLiveDashboardSnapshot } from '@/components/dashboard/snapshot/useLiveDashboardSnapshot'
import { revealDashboardAgent } from '@/components/dashboard/navigation/reveal-dashboard-agent'
import type { DashboardCard } from '../../../../../shared/agent-status/presentation/dashboard-snapshot'
import { AeroSessionStripTabs } from './AeroSessionStripTabs'
import {
  readAeroSessionStripEnabled,
  subscribeAeroSessionStrip
} from './aero-session-strip-setting'

function LiveAeroSessionStrip(): React.JSX.Element | null {
  const snapshot = useLiveDashboardSnapshot()
  const worktreeId = useAppStoreKey('activeWorktreeId')
  const tabId = useAppStoreKey('activeTabId')
  const open = useCallback((card: DashboardCard) => {
    revealDashboardAgent({
      repoId: card.repoId,
      worktreeId: card.worktreeId,
      tabId: card.tabId,
      leafId: card.leafId,
      ...(card.executionHostId ? { executionHostId: card.executionHostId } : {})
    })
  }, [])
  return (
    <AeroSessionStripTabs
      cards={snapshot.cards}
      activePaneTab={worktreeId && tabId ? `${worktreeId}:${tabId}` : null}
      onOpen={open}
    />
  )
}

/** Mounted above the workspace; off in Settings > General, which also skips the live snapshot. */
export function AeroSessionStrip(): React.JSX.Element | null {
  const enabled = useSyncExternalStore(subscribeAeroSessionStrip, readAeroSessionStripEnabled)
  return enabled ? <LiveAeroSessionStrip /> : null
}
