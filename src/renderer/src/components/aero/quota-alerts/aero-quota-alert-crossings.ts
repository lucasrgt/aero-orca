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

function windowsOf(p: ProviderRateLimits): [AeroQuotaKind, RateLimitWindow | null | undefined][] {
  return [
    ['session', p.session],
    ['weekly', p.weekly],
    ['monthly', p.monthly],
    ['fable', p.fableWeekly]
  ]
}

/** Windows that crossed their threshold since the last check. A window is announced once and
 *  re-armed only when it drops back below (its reset), so a jittering reset time never repeats it. */
export function aeroQuotaCrossings(
  state: RateLimitState,
  settings: AeroQuotaAlertSettings,
  fired: ReadonlySet<string>,
  now: number
): { crossings: AeroQuotaCrossing[]; fired: Set<string> } {
  const next = new Set(fired)
  const crossings: AeroQuotaCrossing[] = []
  for (const p of Object.values(state).filter(isProvider)) {
    // Pooled providers have no plan window; an old reading is kept as it was until a fresh one.
    if (p.buckets?.length || aeroQuotaReadingStale(p, now)) {
      continue
    }
    for (const [kind, window] of windowsOf(p)) {
      const key = `${p.provider}:${kind}`
      const limit = kind === 'session' ? settings.session : settings.weekly
      if (
        !window ||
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
