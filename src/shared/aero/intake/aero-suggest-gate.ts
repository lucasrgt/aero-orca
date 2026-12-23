import type { AeroAutonomyReading } from '../aero-autonomy-control'
import {
  AERO_DISPATCH_MIN_ROOM_PCT,
  AERO_DISPATCH_SESSION_MAX_PCT
} from '../aero-autopilot-dispatch'
import type { AeroCreditWindow } from '../aero-credit-window'
import { allowsAeroSuggestions } from './aero-suggest-plan'

/** The longest one look may take; the credit window must stay open that long. */
export const AERO_SUGGEST_TIMEOUT_MS = 3 * 60_000

export type AeroSuggestCode =
  | 'record'
  | 'off'
  | 'paused'
  | 'stopped'
  | 'grant'
  | 'policy-changed'
  | 'policy-invalid'
  | 'policy-level'
  | 'today'
  | 'room'
  | 'budget'
  | 'usage'
  | 'week'
  | 'ask'
  | 'ceiling'
  | 'window'
  | 'session'
  | 'reserve'
  | 'dollars'
  | 'busy'
  | 'ready'
export type AeroSuggestReason = { code: AeroSuggestCode; detail?: string }

export type AeroIntakePolicyProblem = {
  code: 'policy-changed' | 'policy-invalid' | 'policy-level'
  detail?: string
}

export type AeroSuggestInputs = {
  enabled: boolean
  /** The owner has not resumed unattended work since the app started. */
  paused: boolean
  stopped: boolean
  grant: string
  policyProblem?: AeroIntakePolicyProblem
  /** The attempt of today was already claimed. */
  lookedToday: boolean
  room: number
  budgetSet: boolean
  reading: AeroAutonomyReading
  sessionPct: number | null
  window: AeroCreditWindow
  weeklyReservePct: number
  /** Why the dollar budgets refuse a paid call, or undefined. */
  dollarProblem?: string
  /** A run is active or left its slot behind; the board may not change under it. */
  busy: boolean
  now: number
}

/** autopilot_suggest.rs `gate`: the first check that says no is the reason. */
export function decideAeroSuggest(input: AeroSuggestInputs): AeroSuggestReason {
  const { reading, window, now } = input
  if (!input.enabled) {
    return { code: 'off' }
  }
  if (input.paused) {
    return { code: 'paused' }
  }
  if (input.stopped) {
    return { code: 'stopped' }
  }
  if (!allowsAeroSuggestions(input.grant)) {
    return { code: 'grant' }
  }
  if (input.policyProblem) {
    return input.policyProblem
  }
  if (input.lookedToday) {
    return { code: 'today' }
  }
  if (input.room <= 0) {
    return { code: 'room' }
  }
  if (!input.budgetSet) {
    return { code: 'budget' }
  }
  if (!reading.known) {
    return { code: 'usage', detail: reading.reason }
  }
  if (window.kind === 'waiting-for-week') {
    return { code: 'week' }
  }
  if (window.kind === 'ask') {
    return { code: 'ask' }
  }
  if (window.kind === 'unknown' || window.ceiling === null || reading.resetsAt <= now) {
    return { code: 'usage' }
  }
  if (window.ceiling - reading.usedPct < AERO_DISPATCH_MIN_ROOM_PCT) {
    return { code: 'ceiling' }
  }
  if (window.until - now < AERO_SUGGEST_TIMEOUT_MS) {
    return { code: 'window' }
  }
  if (reading.sessionExhausted || (input.sessionPct ?? 0) >= AERO_DISPATCH_SESSION_MAX_PCT) {
    return { code: 'session' }
  }
  if (reading.usedPct >= 100 - input.weeklyReservePct) {
    return { code: 'reserve' }
  }
  if (input.dollarProblem !== undefined) {
    return { code: 'dollars', detail: input.dollarProblem }
  }
  return { code: input.busy ? 'busy' : 'ready' }
}
