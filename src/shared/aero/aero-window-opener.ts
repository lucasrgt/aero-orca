import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { ProviderRateLimits } from '../agent-usage/rate-limits/rate-limit-types'

/** window_scheduler.rs `WINDOW_MIN`: a window starts on the hour of its first request and lasts 5 hours. */
export const AERO_CLAUDE_WINDOW_MS = 5 * 60 * 60_000
/** A time that passed while the app was closed or busy still counts for this long. */
export const AERO_OPENER_GRACE_MS = 30 * 60_000
export const AERO_OPENER_MAX_TIMES = 6

const unique = (values: readonly unknown[]) => new Set(values).size === values.length

/** Weekdays (0 = Sunday) and local clock times. */
export const AeroOpenerSchedule = lazyZodSchema(() =>
  z.strictObject({
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7).refine(unique),
    times: z
      .array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/))
      .min(1)
      .max(AERO_OPENER_MAX_TIMES)
      .refine(unique)
  })
)
export type AeroOpenerSchedule = z.infer<typeof AeroOpenerSchedule>
/** window_scheduler.rs `preset_three_windows`: three back-to-back windows on weekdays. */
export const AERO_OPENER_DEFAULT_SCHEDULE: AeroOpenerSchedule = {
  days: [1, 2, 3, 4, 5],
  times: ['06:00', '11:00', '16:00']
}

/** `sending` is written before the request; a crash leaves it, and that time is never tried again. */
export const AeroOpenerOutcome = lazyZodSchema(() =>
  z.enum(['sending', 'sent', 'waiting', 'skipped', 'failed'])
)
export const AeroOpenerCode = lazyZodSchema(() =>
  z.enum(['', 'open', 'week', 'account', 'usage', 'stopped', 'error'])
)
export type AeroOpenerCode = z.infer<typeof AeroOpenerCode>
export const AeroOpenerLast = lazyZodSchema(() =>
  z.strictObject({
    slot: z.string(),
    at: z.number().finite(),
    outcome: AeroOpenerOutcome,
    code: AeroOpenerCode,
    detail: z.string()
  })
)
export type AeroOpenerLast = z.infer<typeof AeroOpenerLast>

export type AeroOpenerStatus = {
  enabled: boolean
  schedule: AeroOpenerSchedule
  /** The login that was active when the opener was switched on; no other one is ever used. */
  account?: string
  stopped: boolean
  /** The app started and the owner has not resumed unattended work yet. */
  paused: boolean
  next?: number
  last?: AeroOpenerLast
}
export type AeroOpenerChange = { enabled: boolean; schedule: AeroOpenerSchedule }

const two = (value: number) => String(value).padStart(2, '0')

function slotOn(schedule: AeroOpenerSchedule, now: number, dayOffset: number) {
  const day = new Date(now)
  day.setDate(day.getDate() + dayOffset)
  if (!schedule.days.includes(day.getDay())) {
    return []
  }
  return schedule.times.map((time) => {
    const at = new Date(day)
    at.setHours(Number(time.slice(0, 2)), Number(time.slice(3)), 0, 0)
    return {
      at: at.getTime(),
      // Named by the local date and time, so a clock change never makes one time count twice.
      id: `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())} ${time}`
    }
  })
}
export type AeroOpenerSlot = { at: number; id: string }

/** The latest chosen time that is still inside its grace, or undefined. */
export function dueAeroOpenerSlot(
  schedule: AeroOpenerSchedule,
  now: number
): AeroOpenerSlot | undefined {
  return [...slotOn(schedule, now, -1), ...slotOn(schedule, now, 0)]
    .filter(({ at }) => at <= now && now < at + AERO_OPENER_GRACE_MS)
    .toSorted((a, b) => b.at - a.at)[0]
}

export function nextAeroOpenerSlot(schedule: AeroOpenerSchedule, now: number): number | undefined {
  const upcoming = Array.from({ length: 8 }, (_, offset) => slotOn(schedule, now, offset))
    .flat()
    .map(({ at }) => at)
    .filter((at) => at > now)
  return upcoming.length > 0 ? Math.min(...upcoming) : undefined
}

/** When the window our last request opened ends, at the latest known start. */
export function aeroOpenerWindowEnd(sentAt: number): number {
  const start = new Date(sentAt)
  start.setMinutes(0, 0, 0)
  return start.getTime() + AERO_CLAUDE_WINDOW_MS
}

export type AeroOpenerDecision =
  | { kind: 'send' }
  /** Try again inside the grace, not before `until`. */
  | { kind: 'wait'; code: AeroOpenerCode; until: number }
  | { kind: 'skip'; code: AeroOpenerCode; until?: number }

/** Decides on a reading already bound to the configured account. */
export function decideAeroOpener(input: {
  slot: AeroOpenerSlot
  sentAt: number | null
  limits: ProviderRateLimits | null
  now: number
}): AeroOpenerDecision {
  const { slot, sentAt, limits, now } = input
  const deadline = slot.at + AERO_OPENER_GRACE_MS
  const openUntil = (until: number): AeroOpenerDecision =>
    until < deadline ? { kind: 'wait', code: 'open', until } : { kind: 'skip', code: 'open', until }
  if (sentAt !== null && now < aeroOpenerWindowEnd(sentAt)) {
    return openUntil(aeroOpenerWindowEnd(sentAt))
  }
  if (!limits || limits.provider !== 'claude' || limits.status !== 'ok') {
    return { kind: 'wait', code: 'usage', until: now }
  }
  // An unknown week may be a spent one, and a request then would come out of extra credit.
  const week = limits.weekly?.usedPercent
  if (week === undefined || !Number.isFinite(week)) {
    return { kind: 'wait', code: 'usage', until: now }
  }
  if (week >= 100) {
    return { kind: 'skip', code: 'week' }
  }
  const { session } = limits
  if (session?.resetsAt && session.resetsAt > now) {
    return openUntil(session.resetsAt)
  }
  // Spent quota without a reset time: a window may be open, so it is not a verified idle account.
  if (session && !session.resetsAt && session.usedPercent > 0) {
    return { kind: 'wait', code: 'usage', until: now }
  }
  return { kind: 'send' }
}
