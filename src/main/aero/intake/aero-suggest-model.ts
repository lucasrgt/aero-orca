import { AERO_SUGGEST_TIMEOUT_MS } from '../../../shared/aero/intake/aero-suggest-gate'
import { AERO_SUGGEST_SCHEMA } from '../../../shared/aero/intake/aero-suggest-plan'
import { withAeroSpend } from '../autonomy/aero-spend-ledger'
import { askAeroToollessClaude } from '../autonomy/aero-toolless-claude'

const MAX_USD = 0.5

export type AeroSuggestQuestion = {
  dataDirectory: string
  /** The project, by its autonomy grant key. */
  key: string
  prompt: string
  env: NodeJS.ProcessEnv
  signal: AbortSignal
}

/** The only paid call of the suggestions, inside the dollar budgets. */
export async function askAeroSuggestions(
  { dataDirectory, key, prompt, env, signal }: AeroSuggestQuestion,
  program?: string
): Promise<unknown> {
  return withAeroSpend(
    dataDirectory,
    { surface: 'suggest', key, maxUsd: MAX_USD },
    async (spend) => {
      const { structured } = await askAeroToollessClaude(
        {
          prompt,
          model: 'haiku',
          effort: 'low',
          schema: AERO_SUGGEST_SCHEMA,
          timeoutMs: AERO_SUGGEST_TIMEOUT_MS,
          env,
          signal
        },
        spend,
        program
      )
      return structured
    }
  )
}
