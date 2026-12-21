import { useEffect, useState } from 'react'
import { useAppStore } from '@/store/index'
import { readLiveRuntimePaneTitlesRecord } from '@/store/keyed-subscriptions/live-tab-title-store'
import { readRuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import { getStructuredChatTabNames } from '@/runtime/native-chat/naming/structured-chat-name-observation'
import { buildDashboardSnapshot } from '@/components/dashboard/snapshot/build-dashboard-snapshot'
import { createDashboardSnapshotReuse } from '@/components/dashboard/snapshot/dashboard-snapshot-reuse'
import { watchSnapshotInputs } from '@/components/dashboard/popout-bridge/useDashboardPopoutBridge'
import type { DashboardCard } from '../../../../../shared/agent-status/presentation/dashboard-snapshot'
import { aeroSessionStripOrder, type AeroStripCard } from './AeroSessionStripTabs'

// The dashboard pop-out's rate: status bursts collapse into one rebuild per 250ms.
const THROTTLE_MS = 250

function stripCard(card: DashboardCard): AeroStripCard {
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

/** The dashboard's cross-project agents, slimmed and throttled for an always-on strip. */
export function useAeroSessionStripCards(): AeroStripCard[] {
  const [cards, setCards] = useState<AeroStripCard[]>([])
  useEffect(() => {
    const reuse = createDashboardSnapshotReuse()
    let last = 0
    let key = ''
    let timer: ReturnType<typeof setTimeout> | null = null
    const build = (): void => {
      last = Date.now()
      const state = useAppStore.getState()
      const snapshot = buildDashboardSnapshot(
        {
          ...state,
          runtimePaneTitlesByTabId: readLiveRuntimePaneTitlesRecord(state.runtimePaneTitlesByTabId),
          runtimeStatusByEnvironmentId: readRuntimeStatuses(),
          chatNames: getStructuredChatTabNames()
        },
        last,
        { reuse, includeCardDetails: false, includeFilterOptions: false }
      )
      const next = aeroSessionStripOrder(snapshot.cards.map(stripCard))
      const nextKey = JSON.stringify(next)
      // A title spinner rebuilds often; only a visible change re-renders the tabs.
      if (nextKey !== key) {
        key = nextKey
        setCards(next)
      }
    }
    const schedule = (): void => {
      const elapsed = Date.now() - last
      if (elapsed >= THROTTLE_MS && !timer) {
        build()
      } else if (!timer) {
        timer = setTimeout(
          () => {
            timer = null
            build()
          },
          Math.max(0, THROTTLE_MS - elapsed)
        )
      }
    }
    build()
    const stopInputs = watchSnapshotInputs(schedule)
    const stopStatuses = useAppStore.getState().subscribeAgentStatusChanges(schedule)
    return () => {
      stopInputs()
      stopStatuses()
      if (timer) {
        clearTimeout(timer)
      }
    }
  }, [])
  return cards
}
