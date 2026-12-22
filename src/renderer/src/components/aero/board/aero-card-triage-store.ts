// The triages running from this window, shared by the readiness section, the card's questions and the
// decisions inbox: a triage takes minutes, and any of them can close or remount while it runs.
import { useCallback, useSyncExternalStore } from 'react'
import type { AeroKanbanRetriage } from '../../../../../shared/aero/aero-kanban-panel'

export type AeroCardTarget = { path: string; board: string; card: string }
export type AeroCardTriage = {
  busy: boolean
  error?: string
  /** What happened after an answer; the answer itself is stored in every case. */
  afterAnswer?: Exclude<AeroKanbanRetriage, 'triaged' | 'open-questions'> | 'failed'
}

const IDLE: AeroCardTriage = { busy: false }
const triages = new Map<string, AeroCardTriage>()
/** Cards answered while a triage ran: its verdict missed the answer, so one more follows it. */
const answeredMeanwhile = new Set<string>()
const listeners = new Set<() => void>()

function keyOf({ path, board, card }: AeroCardTarget): string {
  return JSON.stringify([path, board, card])
}

function update(target: AeroCardTarget, triage: AeroCardTriage): void {
  triages.set(keyOf(target), triage)
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const reasonOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

/** The Triage button; `split` also cuts the card when the judge finds it too big. */
export async function triageAeroCard(target: AeroCardTarget, split = false): Promise<void> {
  if (triages.get(keyOf(target))?.busy) {
    return
  }
  update(target, { busy: true })
  const result = await window.api.aeroKanban.triage({ ...target, split }).then(
    () => IDLE,
    (reason: unknown) => ({ busy: false, error: reasonOf(reason) })
  )
  await settle(target, result)
}

async function settle(target: AeroCardTarget, result: AeroCardTriage): Promise<void> {
  update(target, result)
  if (answeredMeanwhile.delete(keyOf(target))) {
    await retriageAnsweredAeroCard(target)
  }
}

/** After a stored answer: the main process judges the card again when nothing is left to answer. */
export async function retriageAnsweredAeroCard(target: AeroCardTarget): Promise<void> {
  if (triages.get(keyOf(target))?.busy) {
    answeredMeanwhile.add(keyOf(target))
    return
  }
  update(target, { busy: true })
  const result = await window.api.aeroKanban.retriageAnswered(target).then(
    (outcome): AeroCardTriage =>
      outcome === 'triaged' || outcome === 'open-questions'
        ? IDLE
        : { busy: false, afterAnswer: outcome },
    (reason: unknown): AeroCardTriage => ({
      busy: false,
      afterAnswer: 'failed',
      error: reasonOf(reason)
    })
  )
  await settle(target, result)
}

export function useAeroCardTriage(target: AeroCardTarget | null): AeroCardTriage {
  const key = target && keyOf(target)
  return useSyncExternalStore(
    subscribe,
    useCallback(() => (key ? triages.get(key) : undefined) ?? IDLE, [key])
  )
}
