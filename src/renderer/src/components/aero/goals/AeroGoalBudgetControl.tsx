import { useId, useState } from 'react'
import type React from 'react'
import { Gauge } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { formatTokens } from '@/components/stats/usage-formatters'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useTranslate } from '@/i18n/use-translate'
import {
  parseAeroTokenAmount,
  type AeroGoalBudgetResult
} from '../../../../../shared/aero/aero-goal-budget'
import type { AgentJournalThreadGoal } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { setAeroGoalBudget, useAeroGoalBudget } from './aero-goal-budgets-store'

type Refusal = Extract<AeroGoalBudgetResult, { ok: false }>['reason']

/** Fork: the goal's token budget: what it spent of it, and a form to set or remove it. */
export function AeroGoalBudgetControl({
  sessionId,
  goal
}: {
  sessionId: string
  goal: AgentJournalThreadGoal
}): React.JSX.Element | null {
  const t = useTranslate()
  const id = useId()
  const counted = useAeroGoalBudget(sessionId)
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState('200k')
  const [saving, setSaving] = useState(false)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  if (isWebClientLocation() || (goal.status !== 'active' && goal.status !== 'paused')) {
    return null
  }
  const budget =
    goal.tokenBudget !== null
      ? { used: goal.tokensUsed, tokens: goal.tokenBudget }
      : counted?.objective === goal.objective && counted.state !== 'spent'
        ? counted
        : null
  const tokens = parseAeroTokenAmount(amount)
  const apply = (next: number | null): void => {
    setSaving(true)
    setRefusal(null)
    void setAeroGoalBudget(sessionId, next).then((result) => {
      setSaving(false)
      if (result.ok) {
        setOpen(false)
      } else {
        setRefusal(result.reason)
      }
    })
  }
  const label = budget
    ? t('aero.goalBudget.spent', '{{used}} of {{budget}} tokens', {
        used: formatTokens(budget.used),
        budget: formatTokens(budget.tokens)
      })
    : t('aero.goalBudget.set', 'Token budget')
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="xs" className="text-muted-foreground">
          <Gauge aria-hidden className="size-3.5" />
          <span className="tabular-nums">{label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-80 p-3">
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (tokens !== null && !saving) {
              apply(tokens)
            }
          }}
        >
          <Label htmlFor={id}>{t('aero.goalBudget.label', 'Stop the goal after')}</Label>
          <Input
            id={id}
            value={amount}
            aria-invalid={tokens === null}
            aria-describedby={`${id}-help`}
            onChange={(event) => setAmount(event.target.value)}
          />
          <p id={`${id}-help`} className="text-xs text-muted-foreground">
            {t(
              'aero.goalBudget.help',
              'More tokens from now, such as 200k or 1.5m. Counts input and output, without cached reads.'
            )}
          </p>
          {refusal ? (
            <p role="alert" className="text-xs text-destructive">
              {refusal === 'no-goal'
                ? t('aero.goalBudget.noGoal', 'This chat has no goal to limit now.')
                : refusal === 'unsupported'
                  ? t(
                      'aero.goalBudget.unsupported',
                      'This agent does not report what a goal spends.'
                    )
                  : t('aero.goalBudget.refused', 'The budget was not set. Try again.')}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            {budget ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={saving}
                onClick={() => apply(null)}
              >
                {t('aero.goalBudget.remove', 'Remove')}
              </Button>
            ) : null}
            <Button type="submit" size="sm" disabled={tokens === null || saving}>
              {t('aero.goalBudget.apply', 'Set budget')}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}
