import { useState } from 'react'
import { FolderOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { uiNumberFormat } from '@/i18n/ui-intl-formatters'
import { useTranslate } from '@/i18n/use-translate'
import type { AeroRadarBlock } from '../../../../../shared/aero/radar/aero-radar-gate'
import type {
  AeroRadarCard,
  AeroRadarState
} from '../../../../../shared/aero/radar/aero-radar-panel'
import {
  AERO_RADAR_PILOT_DEPTH,
  AERO_RADAR_PILOT_USD,
  aeroRadarPilotRefusal
} from '../../../../../shared/aero/radar/aero-radar-pilot'
import { aeroRadarBlockText, aeroRadarErrorText, aeroRadarPilotLabel } from './aero-radar-labels'
import type { AeroRadarControls } from './use-aero-radar'

const DOLLARS = { style: 'currency', currency: 'USD', maximumFractionDigits: 0 } as const

/** Starts the one paid run that writes the files. Nothing but this button does. */
function BuildPilot({
  card,
  state,
  controls
}: {
  card: AeroRadarCard
  state: AeroRadarState
  controls: AeroRadarControls
}): React.JSX.Element | null {
  const t = useTranslate()
  const { busy, act } = controls
  const [refused, setRefused] = useState<AeroRadarBlock | null>(null)
  const refusal = aeroRadarPilotRefusal(card)
  if (refusal === 'depth') {
    return (
      <p className="text-xs text-muted-foreground">
        {t(
          'aero.radar.pilot.depth',
          'Pilots are for findings at least {{value0}} levels deep. Dig deeper first.',
          { value0: AERO_RADAR_PILOT_DEPTH }
        )}
      </p>
    )
  }
  if (refusal) {
    return null
  }
  const blocked = refused ?? state.pilotBlocked
  const build = async () => {
    setRefused(null)
    await act(async () => setRefused(await window.api.aeroRadar.buildPilot(card.id)))
  }
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {t(
          'aero.radar.pilot.help',
          'Claude writes a small example project in a new folder inside “radar-pilots”, in your home folder: the business case, a landing page and a minimal product. It reads the web and runs nothing. It costs at most {{value0}} and stops after {{value1}} minutes.',
          {
            value0: uiNumberFormat(DOLLARS).format(AERO_RADAR_PILOT_USD),
            value1: state.settings.max_pilot_minutes
          }
        )}
      </p>
      <Button
        size="sm"
        variant="outline"
        disabled={busy || state.running !== null || state.pilotBlocked !== null}
        onClick={() => void build()}
      >
        {card.pilot
          ? t('aero.radar.pilot.retry', 'Try the pilot again')
          : t('aero.radar.pilot.build', 'Write a pilot')}
      </Button>
      {!state.running && blocked && (
        <p role="status" className="text-xs break-words text-muted-foreground">
          {aeroRadarBlockText(t, blocked)}
        </p>
      )}
    </div>
  )
}

/** The example project of a finding. Its text came from a model that read the web. */
export function AeroRadarPilot({
  card,
  state,
  controls
}: {
  card: AeroRadarCard
  state: AeroRadarState
  controls: AeroRadarControls
}): React.JSX.Element {
  const t = useTranslate()
  const { pilot } = card
  const building = state.running?.origin === 'pilot' && state.running.target === card.id
  const status = building ? 'building' : pilot?.status
  return (
    <section className="space-y-2 border-t border-border pt-3">
      <h3 className="text-xs font-medium text-muted-foreground">
        {t('aero.radar.pilot.title', 'Pilot')}
        {status && ` · ${aeroRadarPilotLabel(t, status)}`}
      </h3>
      {pilot?.summary && <p className="text-sm break-words whitespace-pre-wrap">{pilot.summary}</p>}
      {pilot?.error && !building && (
        <p className="text-xs break-words text-destructive">
          {pilot.status === 'failed'
            ? aeroRadarErrorText(t, pilot.error)
            : t('aero.radar.pilot.uncommitted', 'The files have no Git commit: {{value0}}', {
                value0: pilot.error
              })}
        </p>
      )}
      {pilot && pilot.needs.length > 0 && (
        <div className="space-y-1 text-xs">
          <h4 className="text-muted-foreground">
            {t('aero.radar.pilot.needs', 'What it needs from you')}
          </h4>
          <ul className="list-disc space-y-1 pl-4">
            {[...new Set(pilot.needs)].map((need) => (
              <li key={need} className="break-words">
                {need}
              </li>
            ))}
          </ul>
        </div>
      )}
      {pilot?.how_to_run && (
        <div className="space-y-1 text-xs">
          <h4 className="text-muted-foreground">
            {t('aero.radar.pilot.howToRun', 'How to run it')}
          </h4>
          <p className="font-mono break-words whitespace-pre-wrap">{pilot.how_to_run}</p>
        </div>
      )}
      {pilot && pilot.status !== 'failed' && (
        <p className="text-xs">
          {t(
            'aero.radar.pilot.readFirst',
            'Nothing in it was run. Read the code before you run anything.'
          )}
        </p>
      )}
      {pilot?.folder && (
        <Button
          size="xs"
          variant="outline"
          disabled={controls.busy}
          onClick={() => void controls.act(() => window.api.aeroRadar.openPilot(card.id))}
        >
          <FolderOpen className="size-4" />
          {t('aero.radar.pilot.open', 'Open the folder')}
        </Button>
      )}
      {!building && <BuildPilot card={card} state={state} controls={controls} />}
    </section>
  )
}
