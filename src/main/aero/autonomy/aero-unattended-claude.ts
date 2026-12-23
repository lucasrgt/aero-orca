import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import {
  aeroClaudeWeeklyReading,
  type AeroAutonomyReading
} from '../../../shared/aero/aero-autonomy-control'
import { aeroAutonomyRuntime } from './aero-autonomy-runtime'
import {
  bindAeroClaudeAccount,
  currentAeroClaudeBinding,
  type AeroClaudeBinding,
  type AeroUsageService
} from './aero-claude-binding'

export type AeroUnattendedUsage = {
  reading: AeroAutonomyReading
  /** The 5-hour window; null when the account has none. */
  sessionPct: number | null
}

/** The quota of the bound account; an unknown one asks for the reading that the next look finds. */
function usageOf(
  binding: AeroClaudeBinding,
  limits: ProviderRateLimits | null,
  now: number
): AeroUnattendedUsage {
  const reading = aeroClaudeWeeklyReading(
    limits,
    now,
    binding.route === 'account' && binding.accountId
      ? binding.accountId
      : { key: binding.key, system: true }
  )
  if (!reading.known) {
    requestAeroUnattendedUsage(60_000)
  }
  return { reading, sessionPct: limits?.session?.usedPercent ?? null }
}

export function requestAeroUnattendedUsage(notWithinMs: number): void {
  aeroAutonomyRuntime().rateLimits.requestUsageReading('claude', { notWithinMs })
}

/** The quota an unattended run would spend, without preparing a launch. Throws on an unclear account. */
export async function readAeroUnattendedUsage(now: number): Promise<AeroUnattendedUsage> {
  const services = aeroAutonomyRuntime().rateLimits
  const { binding, assertReading } = await currentAeroClaudeBinding(services)
  const limits = (await services.getState()).claude
  assertReading(limits)
  return usageOf(binding, limits, now)
}

/** After a hidden start nothing has read the account yet, and without a reading it cannot be verified. */
export async function awaitAeroClaudeSource(
  service: AeroUsageService,
  signal: AbortSignal,
  waitMs = 30_000
): Promise<void> {
  const known = () => service.usageReadingAccount('claude') !== null
  if (known()) {
    return
  }
  const { promise, resolve, reject } = Promise.withResolvers<void>()
  const abort = () => reject(signal.reason)
  const unsubscribe = service.onStateChange(({ rateLimits }) => {
    // Signed out or turned off: the account check says so.
    if (known() || rateLimits.claude?.status === 'unavailable') {
      resolve()
    }
  })
  const timer = setTimeout(
    () => reject(new Error('The Claude usage of this account could not be read yet')),
    waitMs
  )
  signal.addEventListener('abort', abort, { once: true })
  try {
    signal.throwIfAborted()
    // Refused while another read runs, whose result does as well.
    service.requestUsageReading('claude', { notWithinMs: 0 })
    await promise
  } finally {
    unsubscribe()
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}

/** The account a tool-less or caged unattended run spends, and a way to read its quota while it runs. */
export async function bindAeroUnattendedClaude(baseEnv: NodeJS.ProcessEnv) {
  const services = aeroAutonomyRuntime().rateLimits
  const account = await bindAeroClaudeAccount(services, baseEnv, { recent: true })
  let last = account.limits
  return {
    env: account.env,
    usage: (now: number) => usageOf(account.binding, account.limits, now),
    /** A failed or missing refresh is judged by the last good reading until that goes stale; another
     *  account throws `AeroClaudeAccountMismatch`, which must end a run at once. */
    refresh: async (now: number): Promise<AeroUnattendedUsage> => {
      const limits = (await services.getState()).claude
      account.assertSameAccount()
      if (limits?.usageMetadata?.authProvenance) {
        account.assertCurrent(limits)
      }
      last = limits?.status === 'ok' && limits.usageMetadata?.authProvenance ? limits : last
      return usageOf(account.binding, last, now)
    }
  }
}
export type AeroUnattendedClaude = Pick<
  Awaited<ReturnType<typeof bindAeroUnattendedClaude>>,
  'env' | 'refresh'
>
