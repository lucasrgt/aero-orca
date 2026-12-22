import type {
  ProviderRateLimits,
  RateLimitState,
  RateLimitWindow
} from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { clampUsedPercent } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import {
  AERO_QUOTA_ALERT_OFF,
  type AeroQuotaAlertSettings
} from '../../../../../shared/aero/aero-quota-alerts'
import {
  aeroQuotaReadingStale,
  aeroQuotaWindowEnded,
  type AeroQuotaKind
} from '../usage/aero-quota-windows'

export type AeroQuotaCrossing = {
  provider: ProviderRateLimits['provider']
  kind: AeroQuotaKind
  window: RateLimitWindow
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

/** Windows that crossed their threshold since the last check. A window is announced once per
 *  account and re-armed only when that account's reading drops back below (its reset), so a
 *  jittering reset time or an account switch never repeats it. */
export function aeroQuotaCrossings(
  state: RateLimitState,
  settings: AeroQuotaAlertSettings,
  fired: ReadonlySet<string>,
  now: number
): { crossings: AeroQuotaCrossing[]; fired: Set<string> } {
  const next = new Set(fired)
  const crossings: AeroQuotaCrossing[] = []
  for (const p of Object.values(state).filter(isProvider)) {
    // Pooled providers have no plan window; a failed or old reading keeps every key as it was.
    const usable = p.status === 'ok' || p.status === 'fetching'
    if (p.buckets?.length || !usable || aeroQuotaReadingStale(p, now)) {
      continue
    }
    const account = accountKey(p)
    for (const [kind, window] of windowsOf(p)) {
      // A window missing from one reading (a target switch clears it briefly) is not a reset.
      if (!window) {
        continue
      }
      const key = `${p.provider}:${account}:${kind}`
      const limit = kind === 'session' ? settings.session : settings.weekly
      if (
        limit >= AERO_QUOTA_ALERT_OFF ||
        aeroQuotaWindowEnded(window, now) ||
        clampUsedPercent(window.usedPercent) < limit
      ) {
        next.delete(key)
        continue
      }
      if (!next.has(key)) {
        next.add(key)
        crossings.push({ provider: p.provider, kind, window })
      }
    }
  }
  return { crossings, fired: next }
}

/** The fullest window of one provider at or over its threshold, for the chat's near-limit strip. */
export function aeroQuotaNearLimit(
  state: RateLimitState,
  provider: string,
  settings: AeroQuotaAlertSettings,
  now: number
): AeroQuotaCrossing | null {
  const p = Object.values(state).find((v) => isProvider(v) && v.provider === provider)
  if (!isProvider(p) || p.buckets?.length || (p.status !== 'ok' && p.status !== 'fetching')) {
    return null
  }
  if (aeroQuotaReadingStale(p, now)) {
    return null
  }
  let best: AeroQuotaCrossing | null = null
  for (const [kind, window] of windowsOf(p)) {
    const limit = kind === 'session' ? settings.session : settings.weekly
    if (!window || limit >= AERO_QUOTA_ALERT_OFF || aeroQuotaWindowEnded(window, now)) {
      continue
    }
    const used = clampUsedPercent(window.usedPercent)
    if (used >= limit && (!best || used > clampUsedPercent(best.window.usedPercent))) {
      best = { provider: p.provider, kind, window }
    }
  }
  return best
}
