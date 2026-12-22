// Fork: a token budget for a chat's goal. Codex keeps its own; for Claude, main counts and stops it.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const AERO_GOAL_BUDGET_MIN = 1_000
export const AERO_GOAL_BUDGET_MAX = 1_000_000_000

const budgetSchema = lazyZodSchema(() =>
  z.object({
    sessionId: z.string().min(1),
    /** The goal it was set on: another goal in the same chat starts without it. */
    objective: z.string(),
    tokens: z.number().int().min(AERO_GOAL_BUDGET_MIN).max(AERO_GOAL_BUDGET_MAX),
    used: z.number().int().min(0),
    state: z.enum(['counting', 'stopping', 'spent'])
  })
)

export type AeroGoalBudget = z.infer<typeof budgetSchema>

export function parseAeroGoalBudgets(raw: string | null): AeroGoalBudget[] {
  try {
    const value: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(value)
      ? value.flatMap((entry) => {
          const parsed = budgetSchema.safeParse(entry)
          return parsed.success ? [parsed.data] : []
        })
      : []
  } catch {
    return []
  }
}

/** `200000`, `200k`, `1.5m`: tokens, or null when it is not a budget. */
export function parseAeroTokenAmount(text: string): number | null {
  const match = /^(\d+(?:[.,]\d+)?)\s*([km])?$/i.exec(text.trim())
  if (!match) {
    return null
  }
  const unit = match[2]?.toLowerCase()
  const tokens = Math.round(
    Number(match[1]!.replace(',', '.')) * (unit === 'm' ? 1_000_000 : unit === 'k' ? 1_000 : 1)
  )
  return tokens >= AERO_GOAL_BUDGET_MIN && tokens <= AERO_GOAL_BUDGET_MAX ? tokens : null
}

export type AeroGoalBudgetResult =
  | { ok: true }
  | { ok: false; reason: 'invalid' | 'no-goal' | 'unsupported' | 'refused' }

export type AeroGoalBudgetApi = {
  /** Claude goals' budgets; Codex reports its own on the goal. */
  list: () => Promise<AeroGoalBudget[]>
  /** Stops the chat's goal after this many more tokens; null takes the budget off. */
  set: (sessionId: string, tokens: number | null) => Promise<AeroGoalBudgetResult>
  dismiss: (sessionId: string) => Promise<void>
  onChanged: (callback: (list: AeroGoalBudget[]) => void) => () => void
}
