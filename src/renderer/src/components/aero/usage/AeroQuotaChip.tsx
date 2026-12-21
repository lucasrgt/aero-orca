// Fork: the AeroFortress quota meter — `5h 42% · 16:00 | wk 61% · Mon` — for every plan provider.
import React from 'react'
import { AlertTriangle } from 'lucide-react'
import { useTranslate, useIntlLocale, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useNow } from '@/lib/window-activity/use-now'
import type {
  ProviderRateLimits,
  RateLimitWindow
} from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { validResetAt } from '../../../../../shared/agent-usage/rate-limits/rate-limit-reset-format'
import {
  clampUsedPercent,
  getDisplayedUsagePercentage,
  type UsagePercentageDisplay
} from '../../../../../shared/agent-usage/display/usage-percentage-display'
import { getProviderDisplayName } from '../../../../../shared/agent-usage/display/usage-provider-windows'
import type { StatusBarUsageMode } from '../../../../../shared/status-bar/status-bar-usage-mode'
import { ProviderIcon } from '../../status-bar/usage/provider-usage-labels'
import { getUsageHealthTone, type UsageHealthTone } from '../../status-bar/usage/usage-health-tone'
import { formatCompactResetDuration } from '../../status-bar/usage/rate-limit-window-localized-label'
import {
  aeroQuotaReadingStale,
  aeroQuotaWindowEnded,
  aeroSessionForecast,
  aeroWeeklyPace,
  type AeroQuotaWindows
} from './aero-quota-windows'

const TONE_TEXT: Record<UsageHealthTone, string> = {
  healthy: 'text-foreground',
  warning: 'text-yellow-600 dark:text-yellow-500',
  urgent: 'text-red-500'
}

type Kind = 'session' | 'weekly'

function clock(at: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).format(at)
}

function weekday(at: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(at).replace(/\.$/, '')
}

function tag(kind: Kind, t: Translate): string {
  return kind === 'session' ? t('aero.quota.sessionTag', '5h') : t('aero.quota.weekTag', 'wk')
}

function QuotaWindowText({
  kind,
  window,
  now,
  display,
  showReset,
  locale
}: {
  kind: Kind
  window: RateLimitWindow
  now: number
  display: UsagePercentageDisplay
  showReset: boolean
  locale: string
}): React.JSX.Element {
  const t = useTranslate()
  const ended = aeroQuotaWindowEnded(window, now)
  const resetsAt = validResetAt(window.resetsAt)
  const reset =
    showReset && !ended && resetsAt !== null
      ? kind === 'session'
        ? clock(resetsAt, locale)
        : weekday(resetsAt, locale)
      : null
  return (
    <span className="tabular-nums whitespace-nowrap">
      <span className="text-muted-foreground">{`${tag(kind, t)} `}</span>
      {ended ? (
        <span className="text-muted-foreground">—</span>
      ) : (
        <span className={TONE_TEXT[getUsageHealthTone(window.usedPercent)]}>
          {`${getDisplayedUsagePercentage(window.usedPercent, display)}%`}
        </span>
      )}
      {reset ? <span className="text-muted-foreground">{` · ${reset}`}</span> : null}
    </span>
  )
}

function windowTitleLine(
  kind: Kind,
  window: RateLimitWindow,
  now: number,
  display: UsagePercentageDisplay,
  t: Translate,
  locale: string
): string {
  const name =
    kind === 'session' ? t('aero.quota.session', 'Session (5h)') : t('aero.quota.weekly', 'Weekly')
  if (aeroQuotaWindowEnded(window, now)) {
    return t('aero.quota.ended', '{{name}}: reset since the last reading', { name })
  }
  const percent = `${getDisplayedUsagePercentage(window.usedPercent, display)}%`
  const resetsAt = validResetAt(window.resetsAt)
  const parts = [`${name}: ${percent}`]
  if (resetsAt !== null) {
    const when =
      kind === 'session'
        ? clock(resetsAt, locale)
        : `${weekday(resetsAt, locale)} ${clock(resetsAt, locale)}`
    parts.push(
      t('aero.quota.resets', 'resets {{when}} (in {{left}})', {
        when,
        left: formatCompactResetDuration(resetsAt - now, t)
      })
    )
  }
  if (kind === 'session') {
    const forecast = aeroSessionForecast(window, now)
    if (forecast.kind === 'runs-out') {
      parts.push(
        clampUsedPercent(window.usedPercent) >= 100
          ? t('aero.quota.spent', 'spent')
          : t('aero.quota.runsOut', 'runs out ~{{at}} at this pace', {
              at: clock(forecast.at, locale)
            })
      )
    } else if (forecast.kind === 'lasts') {
      parts.push(t('aero.quota.lasts', 'lasts until the reset at this pace'))
    }
  } else {
    const pace = aeroWeeklyPace(window, now)
    if (pace.kind === 'even') {
      parts.push(t('aero.quota.paceEven', 'on the even pace for the week'))
    } else if (pace.kind === 'above') {
      parts.push(t('aero.quota.paceAbove', '{{points}} pts above the even pace', pace))
    } else if (pace.kind === 'below') {
      parts.push(t('aero.quota.paceBelow', '{{points}} pts below the even pace', pace))
    }
  }
  return parts.join(' · ')
}

export function AeroQuotaChip({
  p,
  windows,
  mode,
  display,
  failed,
  hostLabel,
  measuring,
  className
}: {
  p: ProviderRateLimits
  windows: AeroQuotaWindows
  mode: StatusBarUsageMode
  display: UsagePercentageDisplay
  /** The last refresh failed, so these bars are kept from an earlier reading. */
  failed: boolean
  hostLabel?: string
  measuring: boolean
  className: string
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  // A shared minute clock, paused while the window is hidden: ends, staleness and resets stay live.
  const now = useNow(60_000, !measuring)
  const stale = failed || aeroQuotaReadingStale(p, now)
  const shown = (
    [
      ['session', windows.session],
      ['weekly', windows.weekly]
    ] as const
  ).filter((entry): entry is [Kind, RateLimitWindow] => entry[1] !== null)
  const title = measuring
    ? undefined
    : [
        getProviderDisplayName(p.provider),
        ...shown.map(([kind, window]) => windowTitleLine(kind, window, now, display, t, locale)),
        stale
          ? t('aero.quota.stale', 'Last real reading {{age}} ago, shown dimmed', {
              age: formatCompactResetDuration(now - p.updatedAt, t)
            })
          : null,
        hostLabel
      ]
        .filter(Boolean)
        .join('\n')
  return (
    <span className={cn(className, stale && 'opacity-60')} title={title}>
      <ProviderIcon provider={p.provider} size={12} />
      {shown.map(([kind, window], index) => (
        <React.Fragment key={kind}>
          {index > 0 ? (
            <span aria-hidden="true" className="h-2.5 w-px shrink-0 bg-border/80" />
          ) : null}
          <QuotaWindowText
            kind={kind}
            window={window}
            now={now}
            display={display}
            showReset={mode === 'verbose'}
            locale={locale}
          />
        </React.Fragment>
      ))}
      {failed ? <AlertTriangle size={11} className="text-muted-foreground/80" /> : null}
    </span>
  )
}
