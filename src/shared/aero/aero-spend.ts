// Fork: AeroFortress dollar budgets, the daily brake on what Aero spends while nobody watches.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const DAY_MS = 24 * 60 * 60_000
/** Claude refuses a smaller `--max-budget-usd`, so less than this left counts as spent. */
export const AERO_SPEND_MIN_USD = 0.01
export const AERO_SPEND_MAX_CAP_USD = 10_000

const cap = lazyZodSchema(() =>
  z.number().finite().min(AERO_SPEND_MIN_USD).max(AERO_SPEND_MAX_CAP_USD).nullable()
)
/** Dollars per local day; null is no cap. `loop` bounds one loop, `agent` one card's agent. */
export const AeroSpendCaps = lazyZodSchema(() =>
  z.strictObject({ daily: cap, loop: cap, agent: cap })
)
export type AeroSpendCaps = z.infer<typeof AeroSpendCaps>
export const hasAeroSpendCaps = (caps: AeroSpendCaps | undefined): boolean =>
  Object.values(caps ?? {}).some((value) => value !== null)
export const noAeroSpendCaps = (): AeroSpendCaps => ({ daily: null, loop: null, agent: null })

/** `suggest` is Autopilot's daily look for work and `ask` a question from Telegram; like `radar`,
 *  only the daily cap bounds them. */
export type AeroSpendSurface = 'loop' | 'agent' | 'radar' | 'suggest' | 'ask'

const usd = lazyZodSchema(() => z.number().finite().nonnegative())
export const AeroSpendEntry = lazyZodSchema(() =>
  z.strictObject({
    id: z.uuid(),
    at: z.number().finite().nonnegative(),
    surface: z.enum(['loop', 'agent', 'opener', 'radar', 'suggest', 'ask']),
    key: z.string().max(4000),
    /** What the run may cost at most; it counts in full until a cost is reported. */
    maxUsd: usd,
    /** The cost the provider reported; null while running, or when a stopped run reported none. */
    usd: usd.nullable(),
    tokens: z.number().int().nonnegative().optional(),
    /** The run is over; `at` is then when it ended. */
    settled: z.boolean().optional(),
    /** The app process that made the reservation; when it is gone, so is the run. */
    owner: z
      .strictObject({ pid: z.number().int().positive(), host: z.string(), platform: z.string() })
      .optional()
  })
)
export type AeroSpendEntry = z.infer<typeof AeroSpendEntry>
export const AeroSpendLedger = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(1),
    entries: z.array(AeroSpendEntry)
  })
)

/** Local midnight, or the owner's own reset when that came later. */
export function aeroSpendCountedFrom(now: number, resetAt: number | undefined): number {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  return Math.max(day.getTime(), resetAt !== undefined && resetAt <= now ? resetAt : 0)
}

export type AeroSpendSum = {
  /** Reported costs. */
  recorded: number
  /** The limits of runs with no reported cost. */
  held: number
  heldRuns: number
}

function sumSpend(entries: readonly AeroSpendEntry[]): AeroSpendSum {
  const sum: AeroSpendSum = { recorded: 0, held: 0, heldRuns: 0 }
  for (const entry of entries) {
    if (entry.usd === null) {
      sum.held += entry.maxUsd
      sum.heldRuns += 1
    } else {
      sum.recorded += entry.usd
    }
  }
  return sum
}

/** Today's entries and every run still going: one started before midnight or a reset still spends.
 *  No run lasts a day, so an older open one belongs to an app that died. */
function countedEntries(entries: readonly AeroSpendEntry[], now: number, resetAt?: number) {
  const from = aeroSpendCountedFrom(now, resetAt)
  return entries.filter(
    (entry) => entry.at >= from || (entry.usd === null && !entry.settled && entry.at > now - DAY_MS)
  )
}

export function aeroSpendToday(
  entries: readonly AeroSpendEntry[],
  now: number,
  resetAt?: number
): AeroSpendSum {
  return sumSpend(countedEntries(entries, now, resetAt))
}

/** Reported costs of the last seven local days; a reset does not hide them. */
export function aeroSpendWeek(entries: readonly AeroSpendEntry[], now: number): number {
  const from = aeroSpendCountedFrom(now - 6 * DAY_MS, undefined)
  return sumSpend(entries.filter((entry) => entry.at >= from)).recorded
}

export type AeroSpendVerdict =
  | { allowed: true; /** Null when no cap applies. */ remaining: number | null }
  | { allowed: false; reason: string }

const money = (value: number): string => `$${value.toFixed(2)}`

/** Whether a new run may start, and the most it may spend. A run already going finishes its work. */
export function decideAeroSpend(input: {
  caps: AeroSpendCaps
  entries: readonly AeroSpendEntry[]
  surface: AeroSpendSurface
  key: string
  now: number
  resetAt?: number
}): AeroSpendVerdict {
  const today = countedEntries(input.entries, input.now, input.resetAt)
  const own = today.filter((entry) => entry.surface === input.surface && entry.key === input.key)
  const limits = [
    { cap: input.caps.daily, entries: today, name: "today's dollar budget" },
    {
      cap: input.surface === 'loop' || input.surface === 'agent' ? input.caps[input.surface] : null,
      entries: own,
      name: input.surface === 'loop' ? "this loop's daily budget" : "this card's daily budget"
    }
  ]
  let remaining: number | null = null
  for (const limit of limits) {
    if (limit.cap === null) {
      continue
    }
    const { recorded, held } = sumSpend(limit.entries)
    // Whole cents, rounded down, so a float residue never lets a run past the cap.
    const left = Math.floor((limit.cap - recorded - held) * 100 + 1e-6) / 100
    if (left < AERO_SPEND_MIN_USD) {
      return {
        allowed: false,
        reason: `Aero autonomy used ${limit.name}: ${money(recorded + held)} of ${money(limit.cap)}. Raise it in the Autonomy tab or wait for midnight`
      }
    }
    remaining = remaining === null ? left : Math.min(remaining, left)
  }
  return { allowed: true, remaining }
}

export type AeroSpendSnapshot = {
  caps: AeroSpendCaps
  today: AeroSpendSum
  weekUsd: number
  /** Set when the ledger cannot be read; nothing starts until it is reset. */
  error?: string
}

export type AeroSpendApi = {
  get: () => Promise<AeroSpendSnapshot>
  setCaps: (caps: AeroSpendCaps) => Promise<AeroSpendSnapshot>
  /** Starts today's count again from zero; the recorded history stays. */
  reset: () => Promise<AeroSpendSnapshot>
}
