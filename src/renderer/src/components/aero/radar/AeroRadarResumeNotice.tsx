import { Button } from '@/components/ui/button'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useTranslate } from '@/i18n/use-translate'
import { visibleAeroText } from '../../../../../shared/aero/aero-facts'
import type { AeroRadarSettings } from '../../../../../shared/aero/radar/aero-radar-settings'
import { AeroFactRow } from '../unattended/AeroFactRow'
import { goalFields, LANGUAGES, limitFields, modelName, pilotFields } from './aero-radar-fields'
import { aeroRadarLensLabel, aeroRadarWindowText } from './aero-radar-labels'
import type { AeroRadarControls } from './use-aero-radar'

const DATE_TIME = { dateStyle: 'medium', timeStyle: 'short' } as const

/** Every value that Resume puts in force. A file may hold what the owner never wrote. */
export function AeroRadarResumeNotice({
  settings,
  controls
}: {
  settings: AeroRadarSettings
  controls: AeroRadarControls
}): React.JSX.Element {
  const t = useTranslate()
  const { busy, act } = controls
  const none = t('aero.radar.resumeNone', 'none')
  const yesOrNo = (value: boolean) =>
    value ? t('aero.radar.resumeYes', 'yes') : t('aero.radar.resumeNo', 'no')
  const facts = [
    [
      t('aero.radar.resumeSwitch', 'Switch'),
      settings.active ? t('aero.radar.resumeOn', 'on') : t('aero.radar.resumeOff', 'off')
    ],
    [
      t('aero.radar.resumeEnd', 'End of the switch'),
      settings.active_until
        ? uiDateTimeFormat(DATE_TIME).format(new Date(settings.active_until))
        : none
    ],
    [
      t('aero.radar.resumeWindows', 'Weekly windows'),
      settings.windows.map(aeroRadarWindowText).join('\n')
    ],
    [t('aero.radar.set.model', 'Model'), modelName(settings.model)],
    ...[...limitFields(t), ...pilotFields(t), ...goalFields(t)].map(({ name, label }) => [
      label,
      String(settings[name])
    ]),
    [
      t('aero.radar.set.fast', 'A little money soon beats a lot later'),
      yesOrNo(settings.prefer_fast)
    ],
    [
      t('aero.radar.set.pilotsOn', 'Let me ask for pilots, one at a time'),
      yesOrNo(settings.pilots_enabled)
    ],
    [
      t('aero.radar.set.lenses', 'Lenses'),
      settings.lenses.map((lens) => aeroRadarLensLabel(t, lens)).join(', ')
    ],
    [t('aero.radar.set.language', 'Language of the findings'), LANGUAGES[settings.language]],
    [t('aero.radar.set.profile', 'Your profile, sent to Claude in every round'), settings.profile],
    [t('aero.radar.set.exclude', 'What you never want to see'), settings.exclude]
  ]
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <p className="text-sm font-medium">
        {t('aero.radar.resumeTitle', 'Radar is paused until you resume it')}
      </p>
      <p className="text-xs text-muted-foreground">
        {t(
          'aero.radar.resumeHelp',
          'It never uses saved settings by itself after the app opens. Check them all: Resume puts them in force.'
        )}
      </p>
      <dl className="space-y-1 text-xs">
        {facts.map(([name, value]) => (
          <AeroFactRow key={name} name={name}>
            {visibleAeroText(value) || none}
          </AeroFactRow>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={busy}
          onClick={() => void act(() => window.api.aeroRadar.resume())}
        >
          {t('aero.radar.resume', 'Resume Radar')}
        </Button>
        {settings.active && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void act(() => window.api.aeroRadar.setActive(false))}
          >
            {t('aero.radar.resumeTurnOff', 'Turn the switch off')}
          </Button>
        )}
      </div>
    </div>
  )
}
