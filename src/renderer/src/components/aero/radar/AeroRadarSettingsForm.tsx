import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import {
  AERO_RADAR_LENSES,
  AERO_RADAR_LIMITS,
  AERO_RADAR_MAX_PROFILE,
  AERO_RADAR_MODELS,
  parseAeroRadarWindow,
  type AeroRadarNumber,
  type AeroRadarSettings
} from '../../../../../shared/aero/radar/aero-radar-settings'
import { localDateTime } from '../board/aero-local-date-time'
import { aeroRadarLensLabel } from './aero-radar-labels'
import type { AeroRadarControls } from './use-aero-radar'

type NumberField = { name: AeroRadarNumber; label: string; help: string }

const goalFields = (t: Translate): NumberField[] => [
  {
    name: 'target_brl_month',
    label: t('aero.radar.set.target', 'Good income (R$ a month)'),
    help: t('aero.radar.set.targetHelp', 'Extra income that already feels very good.')
  },
  {
    name: 'stretch_brl_month',
    label: t('aero.radar.set.stretch', 'Stretch income (R$ a month)'),
    help: t('aero.radar.set.stretchHelp', 'Heat stops growing here. Not under the good income.')
  },
  {
    name: 'hours_week',
    label: t('aero.radar.set.hours', 'Hours a week'),
    help: t('aero.radar.set.hoursHelp', 'Ideas that need more lose heat.')
  },
  {
    name: 'capital_brl',
    label: t('aero.radar.set.capital', 'Capital (R$)'),
    help: t('aero.radar.set.capitalHelp', 'Ideas that need more up front lose heat.')
  }
]
const limitFields = (t: Translate): NumberField[] => [
  {
    name: 'rounds_per_day',
    label: t('aero.radar.set.rounds', 'Rounds a day'),
    help: t('aero.radar.set.roundsHelp', 'Scans and digs together.')
  },
  {
    name: 'gap_minutes',
    label: t('aero.radar.set.gap', 'Minutes between rounds'),
    help: t('aero.radar.set.gapHelp', 'A round that you start does not wait.')
  },
  {
    name: 'weekly_reserve_pct',
    label: t('aero.radar.set.reserve', 'Weekly reserve (%)'),
    help: t('aero.radar.set.reserveHelp', 'Radar never uses this last part of your week.')
  },
  {
    name: 'max_round_minutes',
    label: t('aero.radar.set.longest', 'Longest round (minutes)'),
    help: t('aero.radar.set.longestHelp', 'A longer round is stopped with everything it started.')
  },
  {
    name: 'scans_per_day',
    label: t('aero.radar.set.scans', 'Scans a day'),
    help: t('aero.radar.set.scansHelp', '0 turns the scans off.')
  },
  {
    name: 'auto_digs_per_day',
    label: t('aero.radar.set.autoDigs', 'Digs of its own a day'),
    help: t('aero.radar.set.autoDigsHelp', '0 digs only where you ask.')
  },
  {
    name: 'auto_dig_min_heat',
    label: t('aero.radar.set.minHeat', 'Lowest heat for its own digs'),
    help: t('aero.radar.set.minHeatHelp', 'Also decides what the board reviews.')
  },
  {
    name: 'max_depth',
    label: t('aero.radar.set.depth', 'Deepest dig of its own'),
    help: t('aero.radar.set.depthHelp', 'You can still dig deeper by hand.')
  },
  {
    name: 'board_reviews_per_day',
    label: t('aero.radar.set.board', 'Board reviews a day'),
    help: t('aero.radar.set.boardHelp', 'They have a limit of their own. 0 turns the board off.')
  }
]

/** Each language by its own name. */
const LANGUAGES = { 'pt-BR': 'Português (Brasil)', en: 'English' }
const modelName = (model: string) => `Claude ${model.charAt(0).toUpperCase()}${model.slice(1)}`
const listOf = (text: string) =>
  text
    .split(/[\n,]/)
    .map((line) => line.trim())
    .filter(Boolean)

export function AeroRadarSettingsForm({
  settings,
  controls
}: {
  settings: AeroRadarSettings
  controls: AeroRadarControls
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const { busy, act } = controls
  const [draft, setDraft] = useState(settings)
  const [numbers, setNumbers] = useState<Partial<Record<AeroRadarNumber, string>>>({})
  const [windows, setWindows] = useState(settings.windows.join('\n'))
  const [until, setUntil] = useState(
    settings.active_until ? localDateTime(Date.parse(settings.active_until)) : ''
  )
  const [saved, setSaved] = useState(false)
  const change = (next: Partial<AeroRadarSettings>) => {
    setSaved(false)
    setDraft((current) => ({ ...current, ...next }))
  }
  const textOf = (name: AeroRadarNumber) => numbers[name] ?? String(draft[name])
  const isWrong = (name: AeroRadarNumber) => {
    const text = textOf(name)
    const [min, max] = AERO_RADAR_LIMITS[name]
    return !/^\d+$/.test(text) || Number(text) < min || Number(text) > max
  }
  const goal = goalFields(t)
  const limits = limitFields(t)
  const wrongWindows = listOf(windows).filter((window) => !parseAeroRadarWindow(window))
  const wrongGoal = Number(textOf('stretch_brl_month')) < Number(textOf('target_brl_month'))
  const ready =
    draft.lenses.length > 0 &&
    wrongWindows.length === 0 &&
    !wrongGoal &&
    ![...goal, ...limits].some(({ name }) => isWrong(name))
  const save = async () => {
    const complete = {
      ...draft,
      ...Object.fromEntries(
        Object.entries(numbers).map(([name, text]) => [name, Number(text)] as const)
      ),
      windows: listOf(windows),
      active_until: until ? new Date(until).toISOString() : ''
    }
    if (await act(() => window.api.aeroRadar.save(complete))) {
      setSaved(true)
    }
  }
  const numberInput = ({ name, label, help }: NumberField) => {
    const [min, max] = AERO_RADAR_LIMITS[name]
    const wrong = isWrong(name)
    return (
      <div key={name} className="space-y-1">
        <Label htmlFor={`${id}-${name}`}>{label}</Label>
        <Input
          id={`${id}-${name}`}
          type="number"
          min={min}
          max={max}
          value={textOf(name)}
          disabled={busy}
          aria-invalid={wrong}
          aria-describedby={`${id}-${name}-help`}
          onChange={(event) => {
            const text = event.target.value
            setSaved(false)
            setNumbers((current) => ({ ...current, [name]: text }))
          }}
        />
        <p
          id={`${id}-${name}-help`}
          className={wrong ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
        >
          {wrong
            ? t('aero.radar.set.between', 'Between {{value0}} and {{value1}}', {
                value0: min,
                value1: max
              })
            : help}
        </p>
      </div>
    )
  }
  const textArea = (name: 'profile' | 'exclude', label: string, example: string) => (
    <div className="space-y-1">
      <Label htmlFor={`${id}-${name}`}>{label}</Label>
      <Textarea
        id={`${id}-${name}`}
        className="max-h-60 min-h-20"
        value={draft[name]}
        maxLength={AERO_RADAR_MAX_PROFILE}
        disabled={busy}
        placeholder={example}
        onChange={(event) => change({ [name]: event.target.value })}
      />
    </div>
  )
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (ready) {
          void save()
        }
      }}
    >
      {textArea(
        'profile',
        t('aero.radar.set.profile', 'Your profile, sent to Claude in every round'),
        t(
          'aero.radar.set.profileExample',
          'Skills, languages, hours and money. For example: I write TypeScript and speak Portuguese and English.'
        )
      )}
      {textArea(
        'exclude',
        t('aero.radar.set.exclude', 'What you never want to see'),
        t('aero.radar.set.excludeExample', 'For example: no crypto, no door-to-door sales.')
      )}
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('aero.radar.set.lenses', 'Lenses')}</legend>
        {AERO_RADAR_LENSES.map((lens) => (
          <div key={lens} className="flex items-center gap-2">
            <Checkbox
              id={`${id}-${lens}`}
              checked={draft.lenses.includes(lens)}
              disabled={busy}
              onCheckedChange={(checked) =>
                change({
                  lenses: AERO_RADAR_LENSES.filter((known) =>
                    known === lens ? checked === true : draft.lenses.includes(known)
                  )
                })
              }
            />
            <Label htmlFor={`${id}-${lens}`} variant="control">
              {aeroRadarLensLabel(t, lens)}
            </Label>
          </div>
        ))}
        {draft.lenses.length === 0 && (
          <p className="text-xs text-destructive">
            {t('aero.radar.set.oneLens', 'Choose at least one.')}
          </p>
        )}
      </fieldset>
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">{t('aero.radar.set.goal', 'Your goal')}</legend>
        <div className="grid gap-3 sm:grid-cols-2">{goal.map(numberInput)}</div>
        <div className="flex items-start gap-2">
          <Checkbox
            id={`${id}-fast`}
            className="mt-0.5"
            checked={draft.prefer_fast}
            disabled={busy}
            onCheckedChange={(checked) => change({ prefer_fast: checked === true })}
          />
          <Label htmlFor={`${id}-fast`} variant="control">
            {t('aero.radar.set.fast', 'A little money soon beats a lot later')}
          </Label>
        </div>
      </fieldset>
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">{t('aero.radar.set.when', 'When it runs')}</legend>
        <div className="space-y-1">
          <Label htmlFor={`${id}-until`}>
            {t('aero.radar.set.until', 'The switch stays on until')}
          </Label>
          <Input
            id={`${id}-until`}
            type="datetime-local"
            value={until}
            disabled={busy}
            onChange={(event) => {
              setSaved(false)
              setUntil(event.target.value)
            }}
          />
          <p className="text-xs text-muted-foreground">
            {t('aero.radar.set.untilHelp', 'Empty: until you turn it off.')}
          </p>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-windows`}>
            {t('aero.radar.set.windows', 'Weekly windows, one a line')}
          </Label>
          <Textarea
            id={`${id}-windows`}
            className="max-h-40 min-h-16"
            value={windows}
            disabled={busy}
            aria-invalid={wrongWindows.length > 0}
            placeholder="fri 17:00-sun 04:00"
            onChange={(event) => {
              setSaved(false)
              setWindows(event.target.value)
            }}
          />
          <p
            className={
              wrongWindows.length > 0
                ? 'text-xs break-words text-destructive'
                : 'text-xs text-muted-foreground'
            }
          >
            {wrongWindows.length > 0
              ? t('aero.radar.set.wrongWindow', 'Not a weekly window: {{value0}}', {
                  value0: wrongWindows.join(', ')
                })
              : t(
                  'aero.radar.set.windowsHelp',
                  'Radar is also on inside them, with the switch off. Write the days as mon, tue, wed, thu, fri, sat, sun.'
                )}
          </p>
        </div>
      </fieldset>
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">{t('aero.radar.set.limits', 'Limits')}</legend>
        <div className="grid gap-3 sm:grid-cols-2">{limits.map(numberInput)}</div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`${id}-model`}>{t('aero.radar.set.model', 'Model')}</Label>
          <Select
            value={draft.model}
            disabled={busy}
            onValueChange={(next) => {
              const model = AERO_RADAR_MODELS.find((known) => known === next)
              if (model) {
                change({ model })
              }
            }}
          >
            <SelectTrigger id={`${id}-model`} size="sm" className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {AERO_RADAR_MODELS.map((model) => (
                <SelectItem key={model} value={model}>
                  {modelName(model)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-language`}>
            {t('aero.radar.set.language', 'Language of the findings')}
          </Label>
          <Select
            value={draft.language}
            disabled={busy}
            onValueChange={(next) => change({ language: next === 'en' ? 'en' : 'pt-BR' })}
          >
            <SelectTrigger id={`${id}-language`} size="sm" className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(LANGUAGES).map(([language, name]) => (
                <SelectItem key={language} value={language}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={busy || !ready}>
          {t('aero.radar.set.save', 'Save settings')}
        </Button>
        {saved && (
          <p role="status" className="text-xs text-muted-foreground">
            {t('aero.radar.set.saved', 'Saved.')}
          </p>
        )}
        {wrongGoal && (
          <p className="text-xs text-destructive">
            {t('aero.radar.set.wrongGoal', 'The stretch income is under the good income.')}
          </p>
        )}
      </div>
    </form>
  )
}
