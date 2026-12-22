import { useEffect, useState } from 'react'
import { useAppStore } from '@/store/index'
import { readLiveRuntimePaneTitlesRecord } from '@/store/keyed-subscriptions/live-tab-title-store'
import { readRuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import { getStructuredChatTabNames } from '@/runtime/native-chat/naming/structured-chat-name-observation'
import { buildDashboardSnapshot } from '@/components/dashboard/snapshot/build-dashboard-snapshot'
import { createDashboardSnapshotReuse } from '@/components/dashboard/snapshot/dashboard-snapshot-reuse'
import { watchSnapshotInputs } from '@/components/dashboard/popout-bridge/useDashboardPopoutBridge'
import {
  aeroKeptChatCards,
  aeroSessionStripOrder,
  aeroStripCard,
  type AeroStripCard
} from './aero-session-strip-cards'
import { aeroSessionStripKept } from './aero-session-strip-setting'

// The dashboard pop-out's rate: status bursts collapse into one rebuild per 250ms.
const THROTTLE_MS = 250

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
      const chatNames = getStructuredChatTabNames()
      const snapshot = buildDashboardSnapshot(
        {
          ...state,
          runtimePaneTitlesByTabId: readLiveRuntimePaneTitlesRecord(state.runtimePaneTitlesByTabId),
          runtimeStatusByEnvironmentId: readRuntimeStatuses(),
          chatNames
        },
        last,
        { reuse, includeCardDetails: false, includeFilterOptions: false }
      )
      const kept = aeroSessionStripKept.read()
      const cards = snapshot.cards.map(aeroStripCard)
      cards.push(
        ...aeroKeptChatCards(
          state.unifiedTabsByWorktree,
          reuse.workspacesById,
          chatNames,
          kept,
          cards
        )
      )
      const next = aeroSessionStripOrder(cards, kept)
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
    const stopKept = aeroSessionStripKept.subscribe(build)
    return () => {
      stopKept()
      stopInputs()
      stopStatuses()
      if (timer) {
        clearTimeout(timer)
      }
    }
  }, [])
  return cards
}
