import type React from 'react'
import { useState } from 'react'
import { Gauge, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { aeroQuotaNearLimit } from '../quota-alerts/aero-quota-alert-crossings'
import { useAeroQuotaAlertSettings } from '../quota-alerts/aero-quota-alerts-store'
import { aeroQuotaWindowLine } from '../usage/AeroQuotaChip'

// Keyed by provider:kind, re-armed once that window drops below its threshold (reset times jitter).
const dismissed = new Set<string>()

/** Fork: warns above the composer when this chat's plan window nears its limit (AF parity). */
export function AeroQuotaNearLimitStrip({
  agent
}: {
  agent: string | undefined
}): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const rateLimits = useAppStoreKey('rateLimits')
  const display = useAppStoreKey('usagePercentageDisplay')
  const settings = useAeroQuotaAlertSettings()
  const now = useNow(60_000, !!agent)
  const [, bump] = useState(0)
  const hit = agent ? aeroQuotaNearLimit(rateLimits, agent, settings, now) : null
  if (!hit) {
    for (const key of dismissed) {
      if (key.startsWith(`${agent}:`)) {
        dismissed.delete(key)
      }
    }
    return null
  }
  const key = `${hit.provider}:${hit.kind}`
  if (dismissed.has(key)) {
    return null
  }
  const line = aeroQuotaWindowLine(hit.kind, hit.window, now, display, t, locale)
  return (
    <div
      className="flex h-7 shrink-0 items-center gap-2 px-3 text-xs text-muted-foreground"
      data-aero-quota-near-limit
      data-composer-tray-row=""
    >
      <Gauge className="size-3.5 text-chat-warning" aria-hidden />
      <span className="min-w-0 flex-1 truncate" title={line}>
        {line}
      </span>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t('aero.quotaNearLimit.dismiss', 'Dismiss')}
        title={t('aero.quotaNearLimit.dismiss', 'Dismiss')}
        onClick={() => {
          dismissed.add(key)
          bump((n) => n + 1)
        }}
      >
        <X />
      </Button>
    </div>
  )
}
