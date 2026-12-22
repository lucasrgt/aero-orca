import type { AeroJudgeSpend } from '../../../cli/aero/aero-nya-judge-process'
import { aeroAutonomyRuntime } from '../autonomy/aero-autonomy-runtime'
import { withAeroSpend } from '../autonomy/aero-spend-ledger'
import type { AeroSpendSurface } from '../../../shared/aero/aero-spend'

/** What one verification question may cost; the audit asks one per batch of changes. */
const QUESTION_USD = 2

/** Puts verification's judge inside the same dollar budgets as the card's agent. */
export function aeroAutopilotJudgeSpend(target: {
  surface: AeroSpendSurface
  key: string
}): AeroJudgeSpend {
  return (ask) =>
    withAeroSpend(
      aeroAutonomyRuntime().dataDirectory,
      { ...target, maxUsd: QUESTION_USD },
      (spend) => {
        spend.started()
        return ask(spend.maxUsd, (usd) => spend.report({ usd }))
      }
    )
}
