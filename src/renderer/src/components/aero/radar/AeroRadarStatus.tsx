import { useId, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { formatUiRelativeTimeFromDate } from '@/i18n/relative-time-format'
import { useTranslate } from '@/i18n/use-translate'
import type { AeroRadarBlock } from '../../../../../shared/aero/radar/aero-radar-gate'
import type { AeroRadarState } from '../../../../../shared/aero/radar/aero-radar-panel'
import { AeroRadarResumeNotice } from './AeroRadarResumeNotice'
import { aeroRadarBlockText, aeroRadarErrorText, aeroRadarWorkText } from './aero-radar-labels'
import type { AeroRadarControls } from './use-aero-radar'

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
              : last.origin === 'pilot'
                ? t('aero.radar.pilotWritten', 'Pilot written')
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
          disabled={busy || state.waitsForResume === 'settings'}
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
        <AeroRadarResumeNotice settings={state.settings} controls={controls} />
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
      {!state.treeError && <Today state={state} />}
      {!state.running && !state.waitsForResume && waits && (
        <p role="status" className="text-xs break-words text-muted-foreground">
          {aeroRadarBlockText(t, waits)}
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
