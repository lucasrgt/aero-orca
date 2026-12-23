import { useEffect } from 'react'
import { toast } from 'sonner'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { isMainWindow } from '@/lib/workspace/ownership/window-ownership-identity'
import { validResetAt } from '../../../../../shared/agent-usage/rate-limits/rate-limit-reset-format'
import { clampUsedPercent } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import { getProviderDisplayName } from '../../../../../shared/agent-usage/display/usage-provider-windows'
import { formatCompactResetDuration } from '../../status-bar/usage/rate-limit-window-localized-label'
import { aeroQuotaWindowName } from '../usage/AeroQuotaChip'
import type { AeroQuotaCrossing } from '../../../../../shared/aero/aero-quota-readings'
import { aeroQuotaCrossings } from './aero-quota-alert-crossings'
import {
  readAeroQuotaAlertFired,
  useAeroQuotaAlertSettings,
  writeAeroQuotaAlertFired
} from './aero-quota-alerts-store'

function notice(crossing: AeroQuotaCrossing, now: number, t: Translate) {
  const { provider, kind, window } = crossing
  const title = t('aero.quotaAlerts.noticeTitle', '{{provider}}: {{name}} at {{percent}}%', {
    provider: getProviderDisplayName(provider),
    name: aeroQuotaWindowName(kind, window, t),
    percent: Math.round(clampUsedPercent(window.usedPercent))
  })
  const resetsAt = validResetAt(window.resetsAt)
  const body =
    resetsAt === null
      ? t('aero.quotaAlerts.noticeBodyNoReset', 'Agents stop when it reaches 100%.')
      : t(
          'aero.quotaAlerts.noticeBody',
          'Agents stop when it reaches 100%. It resets in {{left}}.',
          { left: formatCompactResetDuration(resetsAt - now, t) }
        )
  return { title, body }
}

/** Warns once when a plan window crosses the threshold set in Settings > General. */
export function AeroQuotaAlertsGate(): null {
  const t = useTranslate()
  const settings = useAeroQuotaAlertSettings()
  const rateLimits = useAppStoreKey('rateLimits')

  useEffect(() => {
    // Main judges the phone's alerts itself: this window gets no readings while it is hidden.
    if (isMainWindow() && !isWebClientLocation()) {
      void window.api.aeroQuotaAlerts?.setThresholds(settings).catch(() => undefined)
    }
  }, [settings])

  useEffect(() => {
    // Every full window gets each reading: only the main one warns, and a web client never does.
    if (!isMainWindow() || isWebClientLocation()) {
      return
    }
    const now = Date.now()
    const fired = readAeroQuotaAlertFired()
    const result = aeroQuotaCrossings(rateLimits, settings, fired, now)
    if (result.fired.size !== fired.size || [...result.fired].some((key) => !fired.has(key))) {
      writeAeroQuotaAlertFired(result.fired)
    }
    for (const crossing of result.crossings) {
      const { title, body } = notice(crossing, now, t)
      toast.warning(title, { description: body, duration: 15_000 })
      // Main skips the banner while this window has focus, and when notifications are off.
      void window.api.aeroQuotaAlerts?.notify({ title, body }).catch(() => false)
    }
  }, [rateLimits, settings, t])

  return null
}
