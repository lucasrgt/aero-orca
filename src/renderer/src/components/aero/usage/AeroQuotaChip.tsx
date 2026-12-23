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
import {
  formatCompactResetDuration,
  formatWindowLabel
} from '../../status-bar/usage/rate-limit-window-localized-label'
import {
  aeroQuotaReadingStale,
  aeroQuotaWindowEnded,
  type AeroQuotaKind
} from '../../../../../shared/aero/aero-quota-readings'
import { aeroSessionForecast, aeroWeeklyPace, type AeroQuotaWindow } from './aero-quota-windows'

const TONE_TEXT: Record<UsageHealthTone, string> = {
  healthy: 'text-foreground',
  warning: 'text-yellow-600 dark:text-yellow-500',
  urgent: 'text-red-500'
}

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

/** Short tag: the window's own length when a provider's "session" isn't 5 hours. */
function tag(kind: AeroQuotaKind, window: RateLimitWindow, t: Translate): string {
  switch (kind) {
    case 'session':
      return window.windowMinutes === 300
        ? t('aero.quota.sessionTag', '5h')
        : formatWindowLabel(window.windowMinutes)
    case 'weekly':
      return t('aero.quota.weekTag', 'wk')
    case 'monthly':
      return t('aero.quota.monthTag', 'mo')
    case 'fable':
      return 'Fable'
  }
}

export function aeroQuotaWindowName(
  kind: AeroQuotaKind,
  window: RateLimitWindow,
  t: Translate
): string {
  switch (kind) {
    case 'session':
      return window.windowMinutes === 300
        ? t('aero.quota.session', 'Session (5h)')
        : formatWindowLabel(window.windowMinutes)
    case 'weekly':
      return t('aero.quota.weekly', 'Weekly')
    case 'monthly':
      return t('aero.quota.monthly', 'Monthly')
    case 'fable':
      return t('aero.quota.fable', 'Fable (weekly)')
  }
}

/** Session resets show a clock; longer windows the day they reset. */
function resetMark(kind: AeroQuotaKind, at: number, locale: string): string {
  if (kind === 'session') {
    return clock(at, locale)
  }
  return kind === 'monthly'
    ? new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(at)
    : weekday(at, locale)
}

function QuotaWindowText({
  kind,
  window,
  now,
  display,
  showReset,
  locale
}: {
  kind: AeroQuotaKind
  window: RateLimitWindow
  now: number
  display: UsagePercentageDisplay
  showReset: boolean
  locale: string
}): React.JSX.Element {
  const t = useTranslate()
  const ended = aeroQuotaWindowEnded(window, now)
  const resetsAt = validResetAt(window.resetsAt)
  const reset = showReset && !ended && resetsAt !== null ? resetMark(kind, resetsAt, locale) : null
  return (
    <span className="tabular-nums whitespace-nowrap">
      <span className="text-muted-foreground">{`${tag(kind, window, t)} `}</span>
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

/** One window's full line: name, percent, reset with day, pace. Shared with the chat strip. */
export function aeroQuotaWindowLine(
  kind: AeroQuotaKind,
  window: RateLimitWindow,
  now: number,
  display: UsagePercentageDisplay,
  t: Translate,
  locale: string
): string {
  const name = aeroQuotaWindowName(kind, window, t)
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
        : `${resetMark(kind, resetsAt, locale)} ${clock(resetsAt, locale)}`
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
  } else if (kind === 'weekly') {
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
  compact,
  display,
  failed,
  extra,
  hostLabel,
  measuring,
  className
}: {
  p: ProviderRateLimits
  windows: AeroQuotaWindow[]
  mode: StatusBarUsageMode
  /** The bar is short of room: reset marks go, the percentages stay. */
  compact: boolean
  display: UsagePercentageDisplay
  /** The last refresh failed, so these bars are kept from an earlier reading. */
  failed: boolean
  /** Paid usage past the plan, once a window is spent. */
  extra: string | null
  hostLabel?: string
  measuring: boolean
  className: string
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  // A shared minute clock, paused while the window is hidden: ends, staleness and resets stay live.
  const now = useNow(60_000, !measuring)
  const stale = failed || aeroQuotaReadingStale(p, now)
  const title = measuring
    ? undefined
    : [
        getProviderDisplayName(p.provider),
        ...windows.map(({ kind, window }) =>
          aeroQuotaWindowLine(kind, window, now, display, t, locale)
        ),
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
      {windows.map(({ kind, window }, index) => (
        <React.Fragment key={kind}>
          {index > 0 ? (
            <span aria-hidden="true" className="h-2.5 w-px shrink-0 bg-border/80" />
          ) : null}
          <QuotaWindowText
            kind={kind}
            window={window}
            now={now}
            display={display}
            showReset={mode === 'verbose' && !compact}
            locale={locale}
          />
        </React.Fragment>
      ))}
      {extra ? (
        <>
          <span aria-hidden="true" className="h-2.5 w-px shrink-0 bg-border/80" />
          <span className="tabular-nums whitespace-nowrap">{extra}</span>
        </>
      ) : null}
      {failed ? <AlertTriangle size={11} className="text-muted-foreground/80" /> : null}
    </span>
  )
}
