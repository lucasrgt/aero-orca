import { useId, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { formatUiRelativeTimeFromDate } from '@/i18n/relative-time-format'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useTranslate } from '@/i18n/use-translate'
import type { AeroRadarBlock } from '../../../../../shared/aero/radar/aero-radar-gate'
import type { AeroRadarState } from '../../../../../shared/aero/radar/aero-radar-panel'
import { aeroRadarBlockText, aeroRadarErrorText, aeroRadarWorkText } from './aero-radar-labels'
import type { AeroRadarControls } from './use-aero-radar'

const DATE_TIME = { dateStyle: 'medium', timeStyle: 'short' } as const

/** What Resume lets the Radar do again, in the owner's words. */
function ResumeNotice({
  state,
  busy,
  onResume
}: {
  state: AeroRadarState
  busy: boolean
  onResume: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { settings } = state
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <p className="text-sm font-medium">
        {t('aero.radar.resumeTitle', 'Radar is paused until you resume it')}
      </p>
      <p className="text-xs text-muted-foreground">
        {t(
          'aero.radar.resumeHelp',
          'It never starts by itself after the app opens. Resume uses the saved settings: up to {{value0}} rounds a day, keeping {{value1}}% of the week for you.',
          { value0: settings.rounds_per_day, value1: settings.weekly_reserve_pct }
        )}
      </p>
      {settings.active && (
        <p className="text-xs break-words">
          {settings.active_until
            ? t('aero.radar.resumeUntil', 'On until {{value0}}', {
                value0: uiDateTimeFormat(DATE_TIME).format(new Date(settings.active_until))
              })
            : t('aero.radar.resumeNoEnd', 'On until you turn it off')}
        </p>
      )}
      {settings.windows.length > 0 && (
        <p className="text-xs break-words">
          {t('aero.radar.resumeWindows', 'Weekly windows: {{value0}}', {
            value0: settings.windows.join(', ')
          })}
        </p>
      )}
      <Button size="sm" disabled={busy} onClick={onResume}>
        {t('aero.radar.resume', 'Resume Radar')}
      </Button>
    </div>
  )
}

function Today({ state }: { state: AeroRadarState }): React.JSX.Element {
  const t = useTranslate()
  const { today, settings, last } = state
  const facts = [
    state.running
      ? [t('aero.radar.now', 'Now'), aeroRadarWorkText(t, state.running)]
      : [t('aero.radar.next', 'Next'), aeroRadarWorkText(t, state.next)],
    [
      t('aero.radar.today', 'Today'),
      t(
        'aero.radar.todayCounts',
        'Rounds {{value0}} of {{value1}} · board {{value2}} of {{value3}}',
        {
          value0: today.rounds,
          value1: settings.rounds_per_day,
          value2: today.boards,
          value3: settings.board_reviews_per_day
        }
      )
    ],
    [
      t('aero.radar.last', 'Last'),
      last
        ? `${formatUiRelativeTimeFromDate(last.at)} · ${
            last.error
              ? aeroRadarErrorText(t, last.error)
              : t('aero.radar.newFindings', 'New findings: {{value0}}', {
                  value0: last.finding_count
                })
          }`
        : t('aero.radar.noRound', 'No round has run yet.')
    ]
  ]
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
      {facts.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** The switch that spends, what the Radar does now and why it waits. */
export function AeroRadarStatus({
  state,
  controls
}: {
  state: AeroRadarState
  controls: AeroRadarControls
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const { busy, act } = controls
  const [refused, setRefused] = useState<AeroRadarBlock | null>(null)
  const runNow = async () => {
    setRefused(null)
    await act(async () => setRefused(await window.api.aeroRadar.runNow()))
  }
  const waits =
    refused ?? (state.active || state.manualBlocked === null ? state.blocked : state.manualBlocked)
  return (
    <section className="space-y-3" aria-label={t('aero.radar.status', 'Radar status')}>
      <div className="flex items-start gap-2">
        <Switch
          id={`${id}-on`}
          checked={state.settings.active && !state.waitsForResume}
          disabled={busy}
          onCheckedChange={(active) => void act(() => window.api.aeroRadar.setActive(active))}
        />
        <div className="min-w-0 space-y-1">
          <Label variant="settings" htmlFor={`${id}-on`}>
            {t('aero.radar.enable', 'Research income ideas with leftover credit')}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t(
              'aero.radar.help',
              'Short rounds read the web and spend your Claude credit, within the weekly budget and the credit windows of the Autonomy tab. They cannot touch files or run commands.'
            )}
          </p>
        </div>
      </div>
      {state.waitsForResume && (
        <ResumeNotice
          state={state}
          busy={busy}
          onResume={() => void act(() => window.api.aeroRadar.resume())}
        />
      )}
      {state.active && !state.settings.active && (
        <p className="text-xs">
          {t('aero.radar.inWindow', 'On now because of a weekly window.')}{' '}
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => void act(() => window.api.aeroRadar.setActive(false))}
          >
            {t('aero.radar.pauseWindows', 'Pause the windows')}
          </Button>
        </p>
      )}
      <Today state={state} />
      {!state.running && waits && (
        <p role="status" className="text-xs break-words text-muted-foreground">
          {t('aero.radar.waits', 'Waiting: {{value0}}', { value0: aeroRadarBlockText(t, waits) })}
        </p>
      )}
      {state.running ? (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void act(() => window.api.aeroRadar.stop())}
        >
          <Loader2 className="size-4 animate-spin" />
          {t('aero.radar.stop', 'Stop this round')}
        </Button>
      ) : (
        <Button
          size="sm"
          variant="outline"
          disabled={busy || state.treeError !== null || state.manualBlocked !== null}
          onClick={() => void runNow()}
        >
          {t('aero.radar.runNow', 'Run one round now')}
        </Button>
      )}
    </section>
  )
}
