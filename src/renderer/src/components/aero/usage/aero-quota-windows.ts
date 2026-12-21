// Fork: the AeroFortress quota meter's reading of a provider's plan windows.
import type {
  ProviderRateLimits,
  RateLimitWindow
} from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { validResetAt } from '../../../../../shared/agent-usage/rate-limits/rate-limit-reset-format'
import { clampUsedPercent } from '../../../../../shared/agent-usage/display/usage-percentage-display'

/** A reading older than this is shown dimmed: the last real value, never a guess. Why 30: Orca
 *  polls every 15 minutes, so only a missed poll should dim it. */
export const AERO_QUOTA_STALE_MS = 30 * 60_000
const FORECAST_MIN_ELAPSED_MS = 10 * 60_000

export type AeroQuotaKind = 'session' | 'weekly' | 'monthly' | 'fable'
export type AeroQuotaWindow = { kind: AeroQuotaKind; window: RateLimitWindow }

/** Claude's Fable limit only joins the chip once it nearly blocks Fable turns. */
const FABLE_SHOWN_FROM_PERCENT = 80

/** The same windows for every plan provider; pooled providers keep Orca's own chip. A monthly
 *  limit (Codex, OpenCode Go, Kimi) stays: it blocks the account like the others. */
export function aeroQuotaWindows(p: ProviderRateLimits): AeroQuotaWindow[] | null {
  if (p.buckets?.length || (!p.session && !p.weekly)) {
    return null
  }
  const fable = p.fableWeekly
  return [
    p.session ? { kind: 'session' as const, window: p.session } : null,
    p.weekly ? { kind: 'weekly' as const, window: p.weekly } : null,
    p.monthly ? { kind: 'monthly' as const, window: p.monthly } : null,
    fable && clampUsedPercent(fable.usedPercent) >= FABLE_SHOWN_FROM_PERCENT
      ? { kind: 'fable' as const, window: fable }
      : null
  ].filter((entry) => entry !== null)
}

/** A window whose reset has passed since the reading: shown as a dash until the next one. */
export function aeroQuotaWindowEnded(window: RateLimitWindow, now: number): boolean {
  const resetsAt = validResetAt(window.resetsAt)
  return resetsAt !== null && resetsAt <= now
}

/** A snapshot without a read time (rehydrated, partial) has no age to judge. */
export function aeroQuotaReadingStale(p: ProviderRateLimits, now: number): boolean {
  return p.updatedAt > 0 && now - p.updatedAt > AERO_QUOTA_STALE_MS
}

export type AeroSessionForecast =
  | { kind: 'none' }
  | { kind: 'runs-out'; at: number }
  | { kind: 'lasts' }

/** Straight-line burn from the window's start: when the session runs out at this pace. */
export function aeroSessionForecast(window: RateLimitWindow, now: number): AeroSessionForecast {
  const resetsAt = validResetAt(window.resetsAt)
  const used = clampUsedPercent(window.usedPercent)
  if (resetsAt === null || resetsAt <= now || used <= 0 || window.windowMinutes <= 0) {
    return { kind: 'none' }
  }
  const elapsed = now - (resetsAt - window.windowMinutes * 60_000)
  if (elapsed < FORECAST_MIN_ELAPSED_MS) {
    return { kind: 'none' }
  }
  if (used >= 100) {
    return { kind: 'runs-out', at: now }
  }
  const at = now + ((100 - used) * elapsed) / used
  return at < resetsAt ? { kind: 'runs-out', at } : { kind: 'lasts' }
}

export type AeroWeeklyPace =
  | { kind: 'none' }
  | { kind: 'even' }
  | { kind: 'above'; points: number }
  | { kind: 'below'; points: number }

/** Distance from an even spend across the week, in percentage points. */
export function aeroWeeklyPace(window: RateLimitWindow, now: number): AeroWeeklyPace {
  const resetsAt = validResetAt(window.resetsAt)
  if (resetsAt === null || resetsAt <= now || window.windowMinutes <= 0) {
    return { kind: 'none' }
  }
  const length = window.windowMinutes * 60_000
  const elapsed = Math.min(1, Math.max(0, (now - (resetsAt - length)) / length))
  const delta = clampUsedPercent(window.usedPercent) - elapsed * 100
  if (Math.abs(delta) < 1) {
    return { kind: 'even' }
  }
  const points = Math.round(Math.abs(delta))
  return delta > 0 ? { kind: 'above', points } : { kind: 'below', points }
}
