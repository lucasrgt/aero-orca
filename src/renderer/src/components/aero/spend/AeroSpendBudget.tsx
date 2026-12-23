import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger
} from '@/components/ui/accordion'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import {
  AERO_SPEND_MAX_CAP_USD,
  AERO_SPEND_MIN_USD,
  type AeroSpendCaps,
  type AeroSpendSnapshot
} from '../../../../../shared/aero/aero-spend'
import { formatApiSpendUsd } from '../../../../../shared/agent-usage/display/api-spend-format'
import { useAeroSpend } from './use-aero-spend'

/** Undefined when the text is not a cap; an empty field is no cap. */
function parseCap(text: string): number | null | undefined {
  if (text.trim() === '') {
    return null
  }
  const value = Math.round(Number(text) * 100) / 100
  return Number.isFinite(value) && value >= AERO_SPEND_MIN_USD && value <= AERO_SPEND_MAX_CAP_USD
    ? value
    : undefined
}

function CapField({
  label,
  value,
  disabled,
  onChange
}: {
  label: string
  value: string
  disabled: boolean
  onChange: (value: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  return (
    <div className="space-y-1">
      <Label variant="settings" htmlFor={id}>
        {label}
      </Label>
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        min={AERO_SPEND_MIN_USD}
        max={AERO_SPEND_MAX_CAP_USD}
        step={0.01}
        placeholder={t('aero.spend.noCap', 'No limit')}
        value={value}
        disabled={disabled}
        aria-invalid={parseCap(value) === undefined}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}

function CapsForm({
  caps,
  busy,
  onSave
}: {
  caps: AeroSpendCaps
  busy: boolean
  onSave: (caps: AeroSpendCaps) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [daily, setDaily] = useState(caps.daily?.toString() ?? '')
  const [agent, setAgent] = useState(caps.agent?.toString() ?? '')
  const [loop, setLoop] = useState(caps.loop?.toString() ?? '')
  const next = { daily: parseCap(daily), agent: parseCap(agent), loop: parseCap(loop) }
  const changed = next.daily !== caps.daily || next.agent !== caps.agent || next.loop !== caps.loop
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        const { daily: day, agent: card, loop: each } = next
        if (day !== undefined && card !== undefined && each !== undefined) {
          onSave({ daily: day, agent: card, loop: each })
        }
      }}
    >
      <CapField
        label={t('aero.spend.daily', 'Everything Aero runs, per day (US$)')}
        value={daily}
        disabled={busy}
        onChange={setDaily}
      />
      <CapField
        label={t('aero.spend.agent', 'Each card’s Autopilot agent, per day (US$)')}
        value={agent}
        disabled={busy}
        onChange={setAgent}
      />
      <CapField
        label={t('aero.spend.loop', 'Each chat loop, per day (US$)')}
        value={loop}
        disabled={busy}
        onChange={setLoop}
      />
      <Button
        type="submit"
        size="sm"
        variant="outline"
        disabled={busy || !changed || Object.values(next).includes(undefined)}
      >
        {t('aero.spend.save', 'Save dollar budgets')}
      </Button>
    </form>
  )
}

function TodayLine({ snapshot }: { snapshot: AeroSpendSnapshot }): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const usd = (value: number): string => formatApiSpendUsd(value, locale)
  const { caps, today } = snapshot
  const counted = today.recorded + today.held
  return (
    <div className="space-y-1 text-xs">
      <p>
        {caps.daily === null
          ? t('aero.spend.today', 'Today: {{used}}', { used: usd(counted) })
          : t('aero.spend.todayOf', 'Today: {{used}} of {{cap}}', {
              used: usd(counted),
              cap: usd(caps.daily)
            })}
        {' · '}
        {t('aero.spend.week', 'Last 7 days: {{used}}', { used: usd(snapshot.weekUsd) })}
      </p>
      {caps.daily !== null && (
        <Progress
          value={Math.min(100, (counted / caps.daily) * 100)}
          aria-label={t('aero.spend.progress', 'Share of today’s dollar budget used')}
        />
      )}
      {today.heldRuns > 0 && (
        <p className="text-muted-foreground">
          {t(
            'aero.spend.held',
            '{{amount}} of today is the limit of {{count}} runs still going or stopped without reporting a cost.',
            {
              amount: usd(today.held),
              count: today.heldRuns,
              defaultValue_one:
                '{{amount}} of today is the limit of a run still going or stopped without reporting a cost.'
            }
          )}
        </p>
      )}
    </div>
  )
}

/** The Autonomy tab's dollar budgets for unattended work. */
export function AeroSpendBudget(): React.JSX.Element {
  const t = useTranslate()
  const { snapshot, error, busy, setCaps, reset } = useAeroSpend()
  const problem = error ?? snapshot?.error
  return (
    <div className="space-y-1">
      {snapshot && !snapshot.error && <TodayLine snapshot={snapshot} />}
      {problem && (
        <p role="alert" className="break-words text-xs text-destructive">
          {problem}
        </p>
      )}
      {snapshot && (
        <Accordion type="single" collapsible>
          <AccordionItem value="budgets">
            <AccordionTrigger>{t('aero.spend.title', 'Dollar budgets')}</AccordionTrigger>
            <AccordionContent>
              <div className="space-y-3">
                <CapsForm
                  key={JSON.stringify(snapshot.caps)}
                  caps={snapshot.caps}
                  busy={busy}
                  onSave={setCaps}
                />
                <p className="text-xs text-muted-foreground">
                  {t(
                    'aero.spend.explain',
                    'An Autopilot agent may spend only what is left. A loop’s turn always finishes, and the next one waits when a limit is used up. Counts Claude’s costs: what it reports for Autopilot, Radar, questions from Telegram and the 5-hour window opener, and an estimate from tokens for loops. Loops of other agents and the knowledge curator are not counted. Your own messages, including /later, are never blocked.'
                  )}
                </p>
                <Button size="sm" variant="ghost" disabled={busy} onClick={reset}>
                  {t('aero.spend.reset', 'Start today’s count again')}
                </Button>
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
    </div>
  )
}
