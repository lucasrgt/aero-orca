import { z } from 'zod'
import { AeroSpendCaps } from './aero-spend'
import { AERO_WEEK_MS, aeroCreditWindow } from './aero-credit-window'
import { AeroDispatchLimits } from './aero-autopilot-dispatch'
import type { ProviderRateLimits } from '../agent-usage/rate-limits/rate-limit-types'

export const AeroAutonomyLevel = z.enum(['off', 'suggest', 'pr', 'merge', 'deploy'])
const percent = z.number().finite().min(0).max(100)
export const AeroAutonomyControl = z.strictObject({
  version: z.literal(1),
  grants: z.record(z.string(), AeroAutonomyLevel),
  stop: z.strictObject({ engaged: z.boolean(), at: z.string(), reason: z.string().max(4000) }),
  budget: z.strictObject({
    weeklyPct: percent.nullable(),
    temporary: z.strictObject({ pct: percent, until: z.number().finite().positive() }).nullable()
  }),
  credit: z
    .strictObject({
      freePct: percent,
      approvedUntil: z.number().finite().positive().nullable(),
      approvedAccount: z.string().optional(),
      approvedReset: z.number().finite().positive().optional(),
      /** The history entry that set the running block; ending it can be bound to that entry. */
      approvedEntry: z.uuid().optional(),
      ownerActivity: z.record(z.string(), z.number().finite().nonnegative())
    })
    .optional(),
  /** Projects whose decisions wait for the morning report instead of raising the inbox badge. */
  reportOnly: z.record(z.string(), z.boolean()).optional(),
  /** Dollar budgets; `resetAt` is when the owner last started today's count again. */
  spend: z
    .strictObject({ caps: AeroSpendCaps, resetAt: z.number().finite().positive().optional() })
    .optional(),
  /** Projects whose ready cards start by themselves, with the limits of each run; absent is off. */
  dispatch: z.record(z.string(), AeroDispatchLimits).optional(),
  /** Project keys, first to last: whose released work is looked at first. It allows nothing. */
  priority: z.array(z.string()).optional(),
  history: z.array(
    z.strictObject({
      id: z.uuid(),
      at: z.string(),
      action: z.enum([
        'grant',
        'stop',
        'budget',
        'temporary',
        'free-budget',
        'work-block',
        'owner-activity',
        'report-only',
        'spend-caps',
        'spend-reset',
        'import',
        'dispatch',
        'priority'
      ]),
      repo: z.string(),
      note: z.string().max(4000),
      before: z.string(),
      after: z.string()
    })
  )
})
export type AeroAutonomyControl = z.infer<typeof AeroAutonomyControl>
export type AeroAutonomyLevel = z.infer<typeof AeroAutonomyLevel>

export function defaultAeroAutonomyControl(): AeroAutonomyControl {
  return {
    version: 1,
    grants: {},
    stop: { engaged: false, at: '', reason: '' },
    budget: { weeklyPct: null, temporary: null },
    history: []
  }
}

/** Two readings of one quota window report its reset this far apart (`claude-usage-window.ts`). */
export const AERO_RESET_TOLERANCE_MS = 60_000

/** An older reading says nothing about what a running task has spent since. */
export const AERO_USAGE_STALE_MS = 15 * 60_000

export type AeroAutonomyReading =
  | { known: false; reason: string }
  | {
      known: true
      usedPct: number
      resetsAt: number
      /** Start of the newest weekly window: a quota week begins only once every window reset. */
      weekStartsAt: number
      accountId: string
      sessionExhausted: boolean
    }

/** Usage readers name System default with a null account id; older paths leave the account out. */
export function isAeroClaudeSystemReading(limits: ProviderRateLimits | null): boolean {
  const metadata = limits?.usageMetadata
  const account = metadata?.readingAccount
  return (
    metadata?.authProvenance === 'system' &&
    (!account || (account.accountId === null && account.runtime === 'host' && !account.wslDistro))
  )
}

export function aeroClaudeWeeklyReading(
  limits: ProviderRateLimits | null,
  now: number,
  expectedAccount: string | { key: string; system: true } | null
): AeroAutonomyReading {
  const unknown = (reason: string): AeroAutonomyReading => ({ known: false, reason })
  if (!expectedAccount) {
    return unknown('The Claude launch account cannot be verified')
  }
  if (!limits || limits.provider !== 'claude' || limits.status !== 'ok') {
    return unknown('Claude usage is unavailable')
  }
  if (
    !Number.isFinite(limits.updatedAt) ||
    limits.updatedAt > now + 60_000 ||
    now - limits.updatedAt > AERO_USAGE_STALE_MS
  ) {
    return unknown('Claude usage is stale')
  }
  const account = limits.usageMetadata?.readingAccount
  if (typeof expectedAccount === 'string') {
    if (
      !account ||
      account.accountId !== expectedAccount ||
      account.runtime !== 'host' ||
      account.wslDistro
    ) {
      return unknown('Claude usage belongs to another or unverifiable account')
    }
  } else if (!isAeroClaudeSystemReading(limits)) {
    return unknown('Claude System default usage has not been bound to the launch account')
  }
  if (!limits.weekly) {
    return unknown('Claude weekly usage is unavailable')
  }
  const windows = [limits.weekly, ...(limits.fableWeekly ? [limits.fableWeekly] : [])]
  if (
    windows.some(
      (window) =>
        !Number.isFinite(window.usedPercent) ||
        window.usedPercent < 0 ||
        window.usedPercent > 100 ||
        window.windowMinutes !== 10080 ||
        window.resetsAt === null ||
        !Number.isFinite(window.resetsAt) ||
        window.resetsAt <= now ||
        window.resetsAt > now + 8 * 24 * 60 * 60_000
    )
  ) {
    return unknown('Claude weekly reset or usage cannot be verified')
  }
  return {
    known: true,
    usedPct: Math.max(...windows.map((window) => window.usedPercent)),
    resetsAt: Math.min(...windows.map((window) => window.resetsAt ?? now)),
    weekStartsAt: Math.max(...windows.map((window) => window.resetsAt ?? now)) - AERO_WEEK_MS,
    accountId: typeof expectedAccount === 'string' ? expectedAccount : expectedAccount.key,
    sessionExhausted: limits.session !== null && limits.session.usedPercent >= 100
  }
}

export function aeroAutonomyCeiling(
  budget: AeroAutonomyControl['budget'],
  now: number
): number | null {
  return budget.temporary && budget.temporary.until > now ? budget.temporary.pct : budget.weeklyPct
}

/** The free window keeps its own ceiling, still bounded by an active temporary one. */
export function aeroAutonomyFreeCeiling(control: AeroAutonomyControl, now: number): number {
  const temporary = control.budget.temporary
  return Math.min(
    control.credit?.freePct ?? 100,
    temporary && temporary.until > now ? temporary.pct : 100
  )
}

export function aeroAutonomyWindow(
  control: AeroAutonomyControl,
  reading: AeroAutonomyReading,
  now: number
) {
  return aeroCreditWindow({
    now,
    reading,
    weeklyPct: aeroAutonomyCeiling(control.budget, now),
    freePct: aeroAutonomyFreeCeiling(control, now),
    approvedUntil:
      reading.known &&
      control.credit?.approvedAccount === reading.accountId &&
      control.credit?.approvedReset !== undefined &&
      Math.abs(control.credit.approvedReset - reading.resetsAt) <= AERO_RESET_TOLERANCE_MS
        ? control.credit.approvedUntil
        : null,
    ownerActivityAt: reading.known
      ? (control.credit?.ownerActivity[reading.accountId] ?? null)
      : null
  })
}

/** Seven nights from the one in progress (it began yesterday before 08:00), each read at 22:00 or
 *  now, whichever is later, so tonight never reads activity from earlier tonight as future. */
export function aeroAutonomyPace(
  control: AeroAutonomyControl,
  reading: AeroAutonomyReading,
  now: number
): { at: number; ceiling: number | null }[] {
  const first = new Date(now)
  if (first.getHours() < 8) {
    first.setDate(first.getDate() - 1)
  }
  return Array.from({ length: 7 }, (_, index) => {
    const night = new Date(first)
    night.setDate(night.getDate() + index)
    night.setHours(22, 0, 0, 0)
    const at = night.getTime()
    return { at, ceiling: aeroAutonomyWindow(control, reading, Math.max(at, now)).ceiling }
  })
}

/** What the credit windows and ceilings say about spending now; no reasons means it may be spent. */
export function aeroAutonomyCredit(
  control: AeroAutonomyControl,
  reading: AeroAutonomyReading,
  now: number
) {
  const window = aeroAutonomyWindow(control, reading, now)
  const reasons: string[] = []
  if (window.kind === 'unknown') {
    reasons.push('The credit window cannot be verified')
  } else if (window.kind === 'waiting-for-week') {
    reasons.push('Autonomy waits for your own activity in this quota week')
  } else if (window.kind === 'ask') {
    reasons.push('Approve a work block before autonomy runs outside its credit windows')
  }
  if (!reading.known) {
    reasons.push(reading.reason)
  } else {
    if (reading.resetsAt <= now) {
      reasons.push('The quota window reset; obtain a new reading before spending')
    }
    if (reading.sessionExhausted) {
      reasons.push('The Claude session quota is exhausted')
    }
    if (window.ceiling !== null && reading.usedPct >= window.ceiling) {
      reasons.push('The weekly autonomy ceiling has been reached')
    }
  }
  return { window, reasons }
}

export function decideAeroAutonomyStart(input: {
  control: AeroAutonomyControl
  policyLevel: string
  repoKey: string
  cardCap: AeroAutonomyLevel
  reading: AeroAutonomyReading
  now: number
}) {
  const levels = AeroAutonomyLevel.options
  const grant = input.control.grants[input.repoKey] ?? 'off'
  const policy = AeroAutonomyLevel.safeParse(input.policyLevel)
  const level =
    levels[
      Math.min(
        levels.indexOf(grant),
        levels.indexOf(input.cardCap),
        levels.indexOf(policy.success ? policy.data : 'off')
      )
    ]
  const configuredCeiling = aeroAutonomyCeiling(input.control.budget, input.now)
  const credit = aeroAutonomyCredit(input.control, input.reading, input.now)
  const window = credit.window
  const ceiling = window.ceiling
  const reasons: string[] = []
  if (input.control.stop.engaged) {
    reasons.push('Aero autonomy is stopped')
  }
  if (levels.indexOf(grant) < levels.indexOf('pr')) {
    reasons.push('This project has no personal grant to run Autopilot')
  }
  if (levels.indexOf(level) < levels.indexOf('pr')) {
    reasons.push('The effective autonomy level does not allow a run')
  }
  if (configuredCeiling === null) {
    reasons.push('Set the weekly autonomy budget before running Autopilot')
  }
  // Credit reasons alone pause for credit; anything above withdraws the owner's authorization.
  const authorized = reasons.length === 0
  reasons.push(...credit.reasons)
  return {
    window,
    allowed: reasons.length === 0,
    authorized,
    level,
    ceiling,
    // The reserve is what the configured weekly budget leaves the owner, whatever window is open.
    reserve: configuredCeiling === null ? null : 100 - configuredCeiling,
    used: input.reading.known ? input.reading.usedPct : null,
    reasons
  }
}
