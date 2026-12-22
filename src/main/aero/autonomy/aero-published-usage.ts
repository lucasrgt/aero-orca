// The verified weekly reading: only the app can read the Claude quota and prove whose it is.
import {
  aeroClaudeWeeklyReading,
  type AeroAutonomyReading
} from '../../../shared/aero/aero-autonomy-control'
import type { AeroAgentCredit } from '../../../shared/aero/aero-agent-credit'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'

type Binding = {
  binding: { route: string; accountId: string | null; key: string; configDir: string }
  assertReading: (limits: ProviderRateLimits | null) => void
}

/** The weekly reading of the account Claude launches with now, unknown unless it is provably that one. */
export function verifiedAeroClaudeReading(
  { binding, assertReading }: Binding,
  limits: ProviderRateLimits | null,
  now: number
): AeroAutonomyReading {
  assertReading(limits)
  return aeroClaudeWeeklyReading(
    limits,
    now,
    binding.route === 'account' && binding.accountId
      ? binding.accountId
      : { key: binding.key, system: true }
  )
}

/** The reading and the Claude home it was verified for; a judge run must use this very one. */
export async function readAeroClaudeUsage(
  current: () => Promise<Binding & { limits: ProviderRateLimits | null }>,
  now = Date.now()
): Promise<AeroAgentCredit['usage']> {
  try {
    const bound = await current()
    if (bound.limits && bound.limits.updatedAt > now) {
      throw new Error('The Claude usage reading is dated in the future; check the clock')
    }
    return {
      configDir: bound.binding.configDir,
      reading: verifiedAeroClaudeReading(bound, bound.limits, now),
      updatedAt: bound.limits?.updatedAt
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { configDir: '', reading: { known: false, reason } }
  }
}
