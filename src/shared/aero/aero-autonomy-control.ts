import { z } from 'zod'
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
  history: z.array(
    z.strictObject({
      id: z.uuid(),
      at: z.string(),
      action: z.enum(['grant', 'stop', 'budget', 'temporary']),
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

/** An older reading says nothing about what a running task has spent since. */
export const AERO_USAGE_STALE_MS = 15 * 60_000

export type AeroAutonomyReading =
  | { known: false; reason: string }
  | { known: true; usedPct: number; resetsAt: number; accountId: string; sessionExhausted: boolean }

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
  } else if (account || limits.usageMetadata?.authProvenance !== 'system') {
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
  const ceiling = aeroAutonomyCeiling(input.control.budget, input.now)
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
  if (ceiling === null) {
    reasons.push('Set the weekly autonomy budget before running Autopilot')
  }
  // Credit reasons alone pause for credit; anything above withdraws the owner's authorization.
  const authorized = reasons.length === 0
  if (!input.reading.known) {
    reasons.push(input.reading.reason)
  } else {
    if (input.reading.resetsAt <= input.now) {
      reasons.push('The quota window reset; obtain a new reading before spending')
    }
    if (input.reading.sessionExhausted) {
      reasons.push('The Claude session quota is exhausted')
    }
    if (ceiling !== null && input.reading.usedPct >= ceiling) {
      reasons.push('The weekly autonomy ceiling has been reached')
    }
  }
  return {
    allowed: reasons.length === 0,
    authorized,
    level,
    ceiling,
    reserve: ceiling === null ? null : 100 - ceiling,
    used: input.reading.known ? input.reading.usedPct : null,
    reasons
  }
}
