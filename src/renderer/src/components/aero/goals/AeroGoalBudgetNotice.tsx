import type React from 'react'
import { Gauge, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatTokens } from '@/components/stats/usage-formatters'
import { useTranslate } from '@/i18n/use-translate'
import { NativeChatComposerTabStrip } from '../../native-chat/composer/controls/NativeChatComposerTabStrip'
import { dismissAeroGoalBudget, useAeroGoalBudget } from './aero-goal-budgets-store'

/** Fork: says why a Claude goal ended when its token budget did; its banner went with the goal. */
export function AeroGoalBudgetNotice({
  sessionId
}: {
  sessionId: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const budget = useAeroGoalBudget(sessionId)
  if (budget?.state !== 'spent') {
    return null
  }
  return (
    <NativeChatComposerTabStrip data-aero-goal-budget="spent">
      <Gauge aria-hidden className="mt-1 size-3.5 shrink-0" />
      <p role="status" className="min-w-0 flex-1 truncate py-0.5" title={budget.objective}>
        <span className="font-semibold text-foreground">
          {t('aero.goalBudget.stopped', 'Goal stopped: its budget of {{budget}} tokens is spent', {
            budget: formatTokens(budget.tokens)
          })}
        </span>
        <span>{` • ${budget.objective}`}</span>
      </p>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t('aero.goalBudget.dismiss', 'Dismiss')}
        onClick={() => dismissAeroGoalBudget(sessionId)}
      >
        <X className="size-3.5" />
      </Button>
    </NativeChatComposerTabStrip>
  )
}
