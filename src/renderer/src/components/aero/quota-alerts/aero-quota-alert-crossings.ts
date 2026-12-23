import type { RateLimitState } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { clampUsedPercent } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import type { AeroQuotaAlertSettings } from '../../../../../shared/aero/aero-quota-alerts'
import {
  aeroQuotaReadings,
  type AeroQuotaCrossing
} from '../../../../../shared/aero/aero-quota-readings'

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
  for (const { key, reached, ...crossing } of aeroQuotaReadings(state, settings, now)) {
    if (!reached) {
      next.delete(key)
    } else if (!next.has(key)) {
      next.add(key)
      crossings.push(crossing)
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
  let best: AeroQuotaCrossing | null = null
  for (const reading of aeroQuotaReadings(state, settings, now)) {
    const used = clampUsedPercent(reading.window.usedPercent)
    if (
      reading.reached &&
      reading.provider === provider &&
      (!best || used > clampUsedPercent(best.window.usedPercent))
    ) {
      best = reading
    }
  }
  return best
}
