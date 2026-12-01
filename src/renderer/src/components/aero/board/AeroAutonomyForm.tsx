import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { SecuritySurface } from '@/components/ui/security-surface'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger
} from '@/components/ui/accordion'
import { useTranslate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { AeroAutonomyLevel } from '../../../../../shared/aero/aero-autonomy-control'
import type {
  AeroAutonomyChange,
  AeroAutonomySnapshot
} from '../../../../../shared/aero/aero-autonomy-panel'

export function AeroAutonomyForm({
  snapshot,
  busy,
  open,
  onOpenChange,
  onChange
}: {
  snapshot: AeroAutonomySnapshot
  busy: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onChange: (value: AeroAutonomyChange) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate(),
    id = useId(),
    dateTime = uiDateTimeFormat({ dateStyle: 'medium', timeStyle: 'short' })
  const [grant, setGrant] = useState(snapshot.grant)
  const [budget, setBudget] = useState(snapshot.control.budget.weeklyPct?.toString() ?? '')
  const [cap, setCap] = useState('100'),
    [until, setUntil] = useState(''),
    [note, setNote] = useState('')
  return (
    <Accordion
      type="single"
      collapsible
      value={open ? 'controls' : ''}
      onValueChange={(value) => onOpenChange(value === 'controls')}
    >
      <AccordionItem value="controls">
        <AccordionTrigger>
          {t('aero.autonomy.configure', 'Authorization and weekly budget')}
        </AccordionTrigger>
        <AccordionContent>
          <SecuritySurface>
            <div className="space-y-3">
              <p className="text-xs">
                {t('aero.autonomy.effective', 'Effective run level')}: {snapshot.decision.level}
              </p>
              <Label variant="settings" htmlFor={`${id}-grant`}>
                {t('aero.autonomy.grant', 'Personal authorization for this project')}
              </Label>
              <Select
                value={grant}
                onValueChange={(value) => {
                  const parsed = AeroAutonomyLevel.safeParse(value)
                  if (parsed.success) {
                    setGrant(parsed.data)
                  }
                }}
                disabled={busy}
              >
                <SelectTrigger id={`${id}-grant`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {AeroAutonomyLevel.options.map((level) => (
                    <SelectItem key={level} value={level}>
                      {level}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  void onChange({ action: 'grant', level: grant, note })
                }}
              >
                {t('aero.autonomy.saveGrant', 'Save personal authorization')}
              </Button>
              <p className="text-xs text-muted-foreground">
                {t(
                  'aero.autonomy.cardApproval',
                  'Runs still need your card approval. The repository policy can lower your authorization, never raise it.'
                )}
              </p>
              <Label variant="settings" htmlFor={`${id}-budget`}>
                {t('aero.autonomy.weekly', 'Autonomy may spend up to this weekly percentage')}
              </Label>
              <Input
                id={`${id}-budget`}
                type="number"
                min={0}
                max={100}
                step={1}
                value={budget}
                disabled={busy}
                onChange={(event) => setBudget(event.target.value)}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={
                  busy ||
                  (budget !== '' &&
                    (!Number.isFinite(Number(budget)) ||
                      Number(budget) < 0 ||
                      Number(budget) > 100))
                }
                onClick={() => {
                  void onChange({
                    action: 'budget',
                    pct: budget === '' ? null : Number(budget),
                    note
                  })
                }}
              >
                {t('aero.autonomy.saveBudget', 'Save weekly budget')}
              </Button>
              {snapshot.reading.known ? (
                <div className="space-y-1 text-xs">
                  <Progress
                    value={snapshot.reading.usedPct}
                    aria-label={t('aero.autonomy.weeklyUsed', 'Weekly quota used')}
                  />
                  <p>
                    {snapshot.reading.usedPct.toFixed(1)}% / {snapshot.decision.ceiling ?? '—'}%
                  </p>
                  <p>
                    {t('aero.autonomy.reserve', 'Reserved for you')}:{' '}
                    {snapshot.decision.reserve ?? '—'}%
                  </p>
                  <p>
                    {t('aero.autonomy.reset', 'Quota resets')}:{' '}
                    {dateTime.format(snapshot.reading.resetsAt)}
                  </p>
                </div>
              ) : (
                <p role="status" className="text-xs">
                  {snapshot.reading.reason}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {t(
                  'aero.autonomy.sampled',
                  'Usage is sampled. A running task can spend credit between readings; unknown or expired quota blocks a new run.'
                )}
              </p>
              {snapshot.decision.reasons.map((reason) => (
                <p key={reason} className="text-xs">
                  {reason}
                </p>
              ))}
              <Label variant="settings" htmlFor={`${id}-cap`}>
                {t('aero.autonomy.temporary', 'Temporary weekly ceiling (%)')}
              </Label>
              <Input
                id={`${id}-cap`}
                type="number"
                min={0}
                max={100}
                value={cap}
                disabled={busy}
                onChange={(event) => setCap(event.target.value)}
              />
              <Label variant="settings" htmlFor={`${id}-until`}>
                {t('aero.autonomy.until', 'Revert to the normal budget at')}
              </Label>
              <Input
                id={`${id}-until`}
                type="datetime-local"
                value={until}
                disabled={busy}
                onChange={(event) => setUntil(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                {t(
                  'aero.autonomy.creditWindows',
                  'Weekday nights run from 22:00 to 08:00 with a 20% daily pace. The free window runs Friday 17:00 to Sunday 04:00. Every window ends at the quota reset.'
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={
                    busy ||
                    cap === '' ||
                    !Number.isFinite(Number(cap)) ||
                    Number(cap) < 0 ||
                    Number(cap) > 100
                  }
                  onClick={() => {
                    void onChange({ action: 'free-budget', pct: Number(cap), note })
                  }}
                >
                  {t('aero.autonomy.freeBudget', 'Set free-window ceiling')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    void onChange({ action: 'free-budget', pct: 100, note })
                  }}
                >
                  {t('aero.autonomy.spendAll', 'Allow 100% in the free window')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !Number.isFinite(Date.parse(until))}
                  onClick={() => {
                    void onChange({ action: 'work-block', until: Date.parse(until), note })
                  }}
                >
                  {t('aero.autonomy.approveBlock', 'Approve work until this time')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy || !snapshot.control.credit?.approvedUntil}
                  onClick={() => {
                    void onChange({ action: 'work-block', until: null, note })
                  }}
                >
                  {t('aero.autonomy.endBlock', 'End approved work block')}
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={
                    busy ||
                    !until ||
                    !Number.isFinite(Number(cap)) ||
                    Number(cap) < 0 ||
                    Number(cap) > 100 ||
                    !Number.isFinite(Date.parse(until))
                  }
                  onClick={() => {
                    void onChange({
                      action: 'temporary',
                      cap: { pct: Number(cap), until: Date.parse(until) },
                      note
                    })
                  }}
                >
                  {t('aero.autonomy.saveTemporary', 'Set temporary ceiling')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy || !snapshot.control.budget.temporary}
                  onClick={() => {
                    void onChange({ action: 'temporary', cap: null, note })
                  }}
                >
                  {t('aero.autonomy.clearTemporary', 'Use normal budget now')}
                </Button>
              </div>
              <Label variant="settings" htmlFor={`${id}-note`}>
                {t('aero.autonomy.note', 'Decision note (optional)')}
              </Label>
              <Input
                id={`${id}-note`}
                maxLength={4000}
                value={note}
                disabled={busy}
                onChange={(event) => setNote(event.target.value)}
              />
              <div className="space-y-1 text-xs">
                <h4 className="font-semibold">{t('aero.autonomy.history', 'Decision history')}</h4>
                {snapshot.control.history
                  .slice(-20)
                  .toReversed()
                  .map((event) => (
                    <p key={event.id} className="break-words">
                      {dateTime.format(Date.parse(event.at))} · {event.action}: {event.before} →{' '}
                      {event.after}
                      {event.note ? ` · ${event.note}` : ''}
                    </p>
                  ))}
                <p>
                  {t(
                    'aero.autonomy.retained',
                    'All decisions are retained; showing the latest 20.'
                  )}
                </p>
              </div>
            </div>
          </SecuritySurface>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  )
}
