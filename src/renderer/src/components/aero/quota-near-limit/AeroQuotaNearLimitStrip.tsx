import type React from 'react'
import { useState } from 'react'
import { Gauge, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { aeroQuotaNearLimit } from '../quota-alerts/aero-quota-alert-crossings'
import { useAeroQuotaAlertSettings } from '../quota-alerts/aero-quota-alerts-store'
import { aeroQuotaWindowName } from '../usage/AeroQuotaChip'

const dismissed = new Set<string>()

/** Fork: warns above the composer when this chat's plan window nears its limit (AF parity). */
export function AeroQuotaNearLimitStrip({
  agent
}: {
  agent: string | undefined
}): React.JSX.Element | null {
  const t = useTranslate()
  const rateLimits = useAppStoreKey('rateLimits')
  const settings = useAeroQuotaAlertSettings()
  const now = useNow(60_000, !!agent)
  const [, bump] = useState(0)
  const hit = agent ? aeroQuotaNearLimit(rateLimits, agent, settings, now) : null
  if (!hit) {
    return null
  }
  const key = `${hit.provider}:${hit.kind}:${hit.window.resetsAt ?? ''}`
  if (dismissed.has(key)) {
    return null
  }
  const resetsAt = hit.window.resetsAt ? new Date(hit.window.resetsAt) : null
  const when =
    resetsAt && !Number.isNaN(resetsAt.getTime())
      ? resetsAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : null
  const name = aeroQuotaWindowName(hit.kind, hit.window, t)
  const percent = Math.round(hit.window.usedPercent)
  return (
    <div
      className="flex h-7 shrink-0 items-center gap-2 px-3 text-xs text-muted-foreground"
      data-aero-quota-near-limit
    >
      <Gauge className="size-3.5 text-amber-500" aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        {when
          ? t('aero.quotaNearLimit.withReset', '{{name}} at {{percent}}% · resets {{when}}', {
              name,
              percent,
              when
            })
          : t('aero.quotaNearLimit.plain', '{{name}} at {{percent}}%', { name, percent })}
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
