import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { AeroAutonomyReading } from './aero-autonomy-control'
import type { AeroCreditWindow } from './aero-credit-window'
import type { AeroFact } from './aero-facts'

/** autopilot_dispatch.rs `session_max_pct` and credit.rs `MIN_ROOM_PCT`. */
export const AERO_DISPATCH_SESSION_MAX_PCT = 85
export const AERO_DISPATCH_MIN_ROOM_PCT = 2

/** The limits of every run the dispatcher starts in a project; the same bounds as a run started by hand. */
export const AeroDispatchLimits = lazyZodSchema(() =>
  z.strictObject({
    maxMinutes: z.number().int().min(1).max(120),
    maxBudgetUsd: z.number().finite().min(0.01).max(100)
  })
)
export type AeroDispatchLimits = z.infer<typeof AeroDispatchLimits>
export const AERO_DISPATCH_DEFAULT_LIMITS: AeroDispatchLimits = { maxMinutes: 20, maxBudgetUsd: 2 }

export type AeroDispatchCode =
  | 'off'
  | 'stopped'
  | 'grant'
  | 'policy-changed'
  | 'policy-missing'
  | 'policy-invalid'
  | 'policy-level'
  | 'policy-source'
  | 'checks'
  | 'budget'
  | 'usage'
  | 'week'
  | 'ask'
  | 'ceiling'
  | 'window'
  | 'session'
  | 'busy'
  | 'interrupted'
  | 'merging'
  | 'history'
  | 'daily'
  | 'reserve'
  | 'board'
  | 'empty'
  | 'cards'
  | 'refused'
  | 'ready'

export type AeroDispatchReason = {
  code: AeroDispatchCode
  detail?: string
  /** `cards`: how many cards of the first column were skipped, by why. */
  skipped?: Partial<Record<AeroDispatchSkip, number>>
}

/** `held`: the owner did not confirm this exact text since the app started. `ran`: this exact text already had a run, so only the owner starts it again. */
export const AERO_DISPATCH_SKIPS = [
  'held',
  'triage',
  'blocked',
  'suggested',
  'cooldown',
  'ran',
  'delivered'
] as const
export type AeroDispatchSkip = (typeof AERO_DISPATCH_SKIPS)[number]

export type AeroDispatchCard = {
  id: string
  title: string
  priority: string
  fingerprint: string
  /** Digest of its attachments' contents; the fingerprint covers only their names. */
  attachments?: string
  skip?: AeroDispatchSkip
  /** Everything the fingerprint of a held card covers, for the owner to read before confirming it. */
  facts?: AeroFact[]
}

export type AeroDispatchInputs = {
  enabled: boolean
  limits: AeroDispatchLimits
  stopped: boolean
  granted: boolean
  /** What stops the repository policy from allowing a run, or undefined. */
  policyProblem?: AeroDispatchReason
  checksConfigured: boolean
  budgetSet: boolean
  window: AeroCreditWindow
  reading: AeroAutonomyReading
  sessionPct: number | null
  /** The admission's own verdict, so this list can never allow what it refuses. */
  admission: { allowed: boolean; reasons: string[] }
  runActive: boolean
  slotHeld: boolean
  /** A delivery of this project waits to be merged; a run now would be verified on an older base. */
  merging: boolean
  /** Runs of this project started today, or null when the history cannot be read. */
  runsToday: number | null
  dailyRuns: number
  weeklyReservePct: number
  /** The first column of the policy board in board order, or null when the board is missing. */
  cards: AeroDispatchCard[] | null
  now: number
}

export type AeroDispatchDecision = { reason: AeroDispatchReason; card?: AeroDispatchCard }

const PRIORITIES = ['low', 'medium', 'high', 'urgent']

/** Highest priority first, then the card that sits earliest on the board. */
export function pickAeroDispatchCard(cards: readonly AeroDispatchCard[]): AeroDispatchDecision {
  const rank = (card: AeroDispatchCard) => PRIORITIES.indexOf(card.priority.trim().toLowerCase())
  const skipped: NonNullable<AeroDispatchReason['skipped']> = {}
  let best: AeroDispatchCard | undefined
  for (const card of cards) {
    if (card.skip) {
      skipped[card.skip] = (skipped[card.skip] ?? 0) + 1
    } else if (!best || rank(card) > rank(best)) {
      best = card
    }
  }
  if (best) {
    return { card: best, reason: { code: 'ready' } }
  }
  return { reason: cards.length === 0 ? { code: 'empty' } : { code: 'cards', skipped } }
}

/** autopilot_dispatch.rs `decide`: the first check that says no is the reason. */
export function decideAeroDispatch(input: AeroDispatchInputs): AeroDispatchDecision {
  const no = (code: AeroDispatchCode, detail?: string): AeroDispatchDecision => ({
    reason: detail === undefined ? { code } : { code, detail }
  })
  const { reading, window, now } = input
  if (!input.enabled) {
    return no('off')
  }
  if (input.stopped) {
    return no('stopped')
  }
  if (!input.granted) {
    return no('grant')
  }
  if (input.policyProblem !== undefined) {
    return { reason: input.policyProblem }
  }
  if (!input.checksConfigured) {
    return no('checks')
  }
  if (!input.budgetSet) {
    return no('budget')
  }
  if (!reading.known) {
    return no('usage', reading.reason)
  }
  if (window.kind === 'waiting-for-week') {
    return no('week')
  }
  if (window.kind === 'ask') {
    return no('ask')
  }
  if (window.kind === 'unknown' || window.ceiling === null) {
    return no('usage')
  }
  if (window.ceiling - reading.usedPct < AERO_DISPATCH_MIN_ROOM_PCT) {
    return no('ceiling')
  }
  if (window.until - now < input.limits.maxMinutes * 60_000) {
    return no('window')
  }
  if (reading.sessionExhausted || (input.sessionPct ?? 0) >= AERO_DISPATCH_SESSION_MAX_PCT) {
    return no('session')
  }
  if (input.runActive) {
    return no('busy')
  }
  if (input.slotHeld) {
    return no('interrupted')
  }
  if (input.merging) {
    return no('merging')
  }
  if (input.runsToday === null) {
    return no('history')
  }
  if (input.runsToday >= input.dailyRuns) {
    return no('daily')
  }
  if (reading.usedPct >= 100 - input.weeklyReservePct) {
    return no('reserve')
  }
  if (!input.admission.allowed) {
    return no('refused', input.admission.reasons.join('; '))
  }
  if (input.cards === null) {
    return no('board')
  }
  return pickAeroDispatchCard(input.cards)
}

export type AeroDispatchStart = {
  at: string
  card: string
  title: string
  state: 'claimed' | 'started' | 'refused'
  reason: string
}
export type AeroDispatchMerge = {
  at: string
  card: string
  title: string
  state: 'waiting' | 'stopped' | 'merged'
  reason: string
}
/** Exactly what the owner lets run. */
export type AeroCardApproval = { card: string; fingerprint: string; attachments?: string }
export type AeroHeldCard = AeroCardApproval & { title: string; facts: AeroFact[] }
/** What the Autonomy controls show for one project. */
export type AeroDispatchStatus = {
  enabled: boolean
  limits: AeroDispatchLimits
  /** The grant and the policy both allow merging, so a proven automatic delivery merges by itself. */
  merges: boolean
  reason: AeroDispatchReason
  next?: string
  /** The policy differs from the one the owner accepted, so the project waits. */
  policyChange?: { before: string; after: string; digest: string }
  /** Ready cards that wait for the owner to confirm them. */
  held?: AeroHeldCard[]
  lastStart?: AeroDispatchStart
  lastMerge?: AeroDispatchMerge
}
export type AeroDispatchChange = { enabled: boolean } & AeroDispatchLimits
