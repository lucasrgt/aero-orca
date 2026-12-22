import { AeroJudgeBudgetError, type AeroJudgeSpend } from '../../../cli/aero/aero-nya-judge-process'
import { AeroAutonomyPause } from '../autonomy/aero-autonomy-runtime'
import { releaseAeroSpend, reserveAeroSpend, settleAeroSpend } from '../autonomy/aero-spend-ledger'
import { AERO_SPEND_MIN_USD, type AeroSpendSurface } from '../../../shared/aero/aero-spend'

/** What one verification question may cost; the audit asks one per batch of changes. */
const QUESTION_USD = 2
/** The most of the budget left that verification takes from the agent. */
const SHARE = 0.2

export const aeroAutopilotSpendTarget = (source: string, board: string, card: string) => ({
  surface: 'agent' as const,
  key: `${source}::${board}/${card}`
})

/** Verification's own money. `setAside` comes before the agent starts, so an agent that spends all
 *  of its own cannot fail its finished work; `close` comes when the run ends. */
export function aeroAutopilotJudgeMoney(
  directory: string,
  target: { surface: AeroSpendSurface; key: string }
): {
  setAside: () => Promise<void>
  spend: AeroJudgeSpend
  close: () => Promise<void>
} {
  const held: { id: string; maxUsd: number }[] = []
  let asked = false
  let spent = 0
  const left = () => held.reduce((sum, { maxUsd }) => sum + maxUsd, 0) - spent
  const hold = async (maxUsd: number, share?: number) => {
    held.push(await reserveAeroSpend(directory, { ...target, maxUsd, share }))
  }

  const spend: AeroJudgeSpend = async (ask) => {
    if (left() < QUESTION_USD) {
      await hold(QUESTION_USD - left()).catch((error: unknown) => {
        if (!(error instanceof AeroAutonomyPause) || left() < AERO_SPEND_MIN_USD) {
          throw error
        }
      })
    }
    const maxUsd = Math.min(QUESTION_USD, left())
    let cost = maxUsd
    asked = true
    try {
      return await ask(maxUsd, (usd) => {
        cost = usd ?? maxUsd
      })
    } catch (error) {
      throw error instanceof AeroJudgeBudgetError
        ? new AeroAutonomyPause(
            'credit-paused',
            `Verification needs more than the $${maxUsd.toFixed(2)} its budget had left for one question. Raise the card's or the daily dollar budget in the Autonomy tab`
          )
        : error
    } finally {
      spent += cost
    }
  }

  const close = async (): Promise<void> => {
    try {
      const [first, ...rest] = held
      if (first && asked) {
        await settleAeroSpend(directory, first.id, { usd: spent })
      }
      for (const { id } of asked ? rest : held) {
        await releaseAeroSpend(directory, id)
      }
    } catch (error) {
      // What stays reserved still counts at its limit, so a failed write never frees budget.
      console.error("[aero] Recording verification's spend failed", error)
    }
  }
  return { setAside: () => hold(QUESTION_USD, SHARE), spend, close }
}
