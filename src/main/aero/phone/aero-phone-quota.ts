import { clampUsedPercent } from '../../../shared/agent-usage/display/usage-percentage-display'
import { getProviderDisplayName } from '../../../shared/agent-usage/display/usage-provider-windows'
import { validResetAt } from '../../../shared/agent-usage/rate-limits/rate-limit-reset-format'
import type { AeroQuotaReading } from '../../../shared/aero/aero-quota-readings'
import { translate } from '../../host/aero-translate-port'
import type { AeroPhoneChoice } from './aero-phone-choice'
import type { AeroPhoneMemories, AeroPhoneMemory } from './aero-phone-memory'
import { isRefusedForGood } from './aero-phone-sender'
import { aeroPhoneWhen } from './aero-phone-text'

/** Providers report the same reset a little differently each time. */
const SAME_RESET_MS = 60 * 60_000

function windowName({ kind, window }: AeroQuotaReading): string {
  switch (kind) {
    case 'session':
      return translate('aero.phone.quotaSession', 'session ({{hours}}h)', {
        hours: Math.round(window.windowMinutes / 60)
      })
    case 'weekly':
      return translate('aero.phone.quotaWeekly', 'weekly limit')
    case 'monthly':
      return translate('aero.phone.quotaMonthly', 'monthly limit')
    case 'fable':
      return translate('aero.phone.quotaFable', 'weekly Fable limit')
  }
}

function alertText(reading: AeroQuotaReading, language: string): string {
  const resetsAt = validResetAt(reading.window.resetsAt)
  const values = {
    provider: getProviderDisplayName(reading.provider),
    name: windowName(reading),
    percent: Math.round(clampUsedPercent(reading.window.usedPercent))
  }
  return resetsAt === null
    ? translate(
        'aero.phone.quotaNoReset',
        'Quota alert. {{provider}}, {{name}}: {{percent}}% used. Agents stop at 100%.',
        values
      )
    : translate(
        'aero.phone.quota',
        'Quota alert. {{provider}}, {{name}}: {{percent}}% used. Agents stop at 100%. It resets on {{when}}.',
        {
          ...values,
          when: aeroPhoneWhen(resetsAt, language)
        }
      )
}

export type AeroPhoneQuotaDeps = {
  memory: AeroPhoneMemories
  /** The windows that can be judged now; null while the owner's thresholds are not known yet. */
  quota: () => Promise<AeroQuotaReading[] | null>
  language: () => string
  now: () => number
}

/** Brings what is remembered of each window up to date, and returns what is still to be sent. */
function takeReadings(
  quota: AeroPhoneMemory['quota'],
  readings: readonly AeroQuotaReading[],
  now: number
): AeroQuotaReading[] {
  return readings.filter(({ key, window, reached }) => {
    const known = quota[key]
    const resetsAt = validResetAt(window.resetsAt)
    const sameReset =
      known && resetsAt !== null && Math.abs(resetsAt - known.until) <= SAME_RESET_MS
    if (!reached) {
      // Below again in the same window: a rise back over the threshold is not news.
      if (known && !sameReset && (resetsAt !== null || now >= known.until)) {
        delete quota[key]
      }
      return false
    }
    if (!known || (now >= known.until && !sameReset)) {
      quota[key] = { until: resetsAt ?? now + window.windowMinutes * 60_000, sent: false }
    }
    return !quota[key].sent
  })
}

/** Tells the owner once per window that a plan reached the threshold of the app's own quota alerts. */
export function createAeroPhoneQuota({
  memory: memories,
  quota,
  language,
  now
}: AeroPhoneQuotaDeps) {
  let written = ''
  const persist = async (memory: AeroPhoneMemory): Promise<void> => {
    const text = JSON.stringify(memory)
    if (text !== written) {
      await memories.save(memory)
      written = text
    }
  }
  /** `send` must throw unless `owner` got it; what could not be sent throws and is tried again. */
  return async (owner: AeroPhoneChoice, send: (text: string) => Promise<void>): Promise<void> => {
    const readings = await quota()
    if (!readings) {
      return
    }
    const memory = await memories.of(owner)
    const due = takeReadings(memory.quota, readings, now())
    if (!memory.quotaSeen && readings.length > 0) {
      memory.quotaSeen = true
      due.forEach(({ key }) => (memory.quota[key].sent = true))
    }
    // Before anything is sent: with nowhere to remember it, a restart would send it again.
    await persist(memory)
    let failure: unknown
    for (const reading of due) {
      const window = memory.quota[reading.key]
      if (window.sent) {
        continue
      }
      try {
        await send(alertText(reading, language()))
      } catch (error) {
        if (!isRefusedForGood(error)) {
          failure ??= error
          continue
        }
      }
      window.sent = true
      await persist(memory)
    }
    if (failure !== undefined) {
      throw failure
    }
  }
}
