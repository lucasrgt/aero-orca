import type {
  ProviderRateLimits,
  RateLimitState,
  RateLimitWindow
} from '../agent-usage/rate-limits/rate-limit-types'
import { validResetAt } from '../agent-usage/rate-limits/rate-limit-reset-format'
import { clampUsedPercent } from '../agent-usage/display/usage-percentage-display'
import { AERO_QUOTA_ALERT_OFF, type AeroQuotaAlertSettings } from './aero-quota-alerts'

/** A reading older than this is shown dimmed: the last real value, never a guess. Why 30: Orca
 *  polls every 15 minutes, so only a missed poll should dim it. */
export const AERO_QUOTA_STALE_MS = 30 * 60_000

export type AeroQuotaKind = 'session' | 'weekly' | 'monthly' | 'fable'

/** A window whose reset has passed since the reading: shown as a dash until the next one. */
export function aeroQuotaWindowEnded(window: RateLimitWindow, now: number): boolean {
  const resetsAt = validResetAt(window.resetsAt)
  return resetsAt !== null && resetsAt <= now
}

/** A snapshot without a read time (rehydrated, partial) has no age to judge. */
export function aeroQuotaReadingStale(p: ProviderRateLimits, now: number): boolean {
  return p.updatedAt > 0 && now - p.updatedAt > AERO_QUOTA_STALE_MS
}

export type AeroQuotaCrossing = {
  provider: ProviderRateLimits['provider']
  kind: AeroQuotaKind
  window: RateLimitWindow
}

export type AeroQuotaReading = AeroQuotaCrossing & {
  /** The window of one account, the same from one reading to the next. */
  key: string
  /** Whether it is at its threshold now. */
  reached: boolean
}

function isProvider(value: unknown): value is ProviderRateLimits {
  return !!value && typeof value === 'object' && 'provider' in value && 'session' in value
}

/** The account a reading names: a switch to another account is a separate window to warn about. */
function accountKey(p: ProviderRateLimits): string {
  const slot = p.usageMetadata?.readingAccount
  return slot ? JSON.stringify([slot.accountId, slot.runtime, slot.wslDistro]) : 'default'
}

function windowsOf(p: ProviderRateLimits): [AeroQuotaKind, RateLimitWindow | null | undefined][] {
  return [
    ['session', p.session],
    ['weekly', p.weekly],
    ['monthly', p.monthly],
    ['fable', p.fableWeekly]
  ]
}

/** Every plan window that can be judged now. Left out, so nothing is concluded from them: pooled
 *  providers, a failed or old reading, and a window missing from one (a target switch clears it briefly). */
export function aeroQuotaReadings(
  state: RateLimitState,
  settings: AeroQuotaAlertSettings,
  now: number
): AeroQuotaReading[] {
  return Object.values(state)
    .filter(isProvider)
    .filter(
      (p) =>
        !p.buckets?.length &&
        (p.status === 'ok' || p.status === 'fetching') &&
        !aeroQuotaReadingStale(p, now)
    )
    .flatMap((p) =>
      windowsOf(p).flatMap(([kind, window]) => {
        if (!window) {
          return []
        }
        const limit = kind === 'session' ? settings.session : settings.weekly
        return [
          {
            key: `${p.provider}:${accountKey(p)}:${kind}`,
            provider: p.provider,
            kind,
            window,
            reached:
              limit < AERO_QUOTA_ALERT_OFF &&
              !aeroQuotaWindowEnded(window, now) &&
              clampUsedPercent(window.usedPercent) >= limit
          }
        ]
      })
    )
}
