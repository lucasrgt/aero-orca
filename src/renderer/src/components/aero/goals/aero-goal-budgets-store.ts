import { useSyncExternalStore } from 'react'
import type {
  AeroGoalBudget,
  AeroGoalBudgetResult
} from '../../../../../shared/aero/aero-goal-budget'

const listeners = new Set<() => void>()
let list: AeroGoalBudget[] = []
let unsubscribe: (() => void) | null = null

function publish(next: AeroGoalBudget[]): void {
  list = next
  listeners.forEach((listener) => listener())
}

// Main counts the tokens; this window only shows them.
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const api = window.api.aeroGoalBudget
  if (!unsubscribe && api) {
    unsubscribe = api.onChanged(publish)
    void api
      .list()
      .then(publish)
      .catch(() => {})
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && unsubscribe) {
      unsubscribe()
      unsubscribe = null
    }
  }
}

export function useAeroGoalBudget(sessionId: string): AeroGoalBudget | null {
  return useSyncExternalStore(
    subscribe,
    () => list.find((budget) => budget.sessionId === sessionId) ?? null,
    () => null
  )
}

export async function setAeroGoalBudget(
  sessionId: string,
  tokens: number | null
): Promise<AeroGoalBudgetResult> {
  const refused = { ok: false, reason: 'refused' } as const
  return (await window.api.aeroGoalBudget?.set(sessionId, tokens).catch(() => refused)) ?? refused
}

export function dismissAeroGoalBudget(sessionId: string): void {
  void window.api.aeroGoalBudget?.dismiss(sessionId).catch(() => {})
}
