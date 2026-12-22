import { z } from 'zod'
import type { AeroNyaJudge } from '../../shared/aero/aero-nya-check-audit'
import { AERO_NYA_FINDINGS_SCHEMA } from '../../shared/aero/aero-nya-judge'
import { resolveAeroNyaJudgeSetup } from '../../shared/aero/aero-nya-judge-command'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  AeroJudgeExitError,
  createAeroJudge,
  type AeroJudgeExecutionOptions
} from './aero-judge-process'
import { readAeroNyaJudgeSettings } from './aero-nya-judge-config'

/** Runs one question inside a dollar budget: `ask` gets its limit and reports what it cost. */
export type AeroJudgeSpend = (
  ask: (maxUsd: number, report: (usd: number | undefined) => void) => Promise<string>
) => Promise<string>

/** The judge stopped at `--max-budget-usd` before it answered. */
export class AeroJudgeBudgetError extends Error {
  constructor() {
    super('the judge reached its dollar limit before it answered')
  }
}

const Envelope = lazyZodSchema(() =>
  z.object({
    subtype: z.string().optional(),
    is_error: z.boolean().optional(),
    result: z.string().optional(),
    structured_output: z.unknown().optional(),
    total_cost_usd: z.number().finite().nonnegative().optional()
  })
)

/** The answer out of Claude's `--output-format json`, once its cost is reported. */
export function readAeroJudgeEnvelope(
  stdout: string,
  report: (usd: number | undefined) => void
): string {
  const { subtype, is_error, result, structured_output, total_cost_usd } = Envelope.parse(
    JSON.parse(stdout)
  )
  report(total_cost_usd)
  if (subtype === 'error_max_budget_usd') {
    throw new AeroJudgeBudgetError()
  }
  if (is_error || (structured_output === undefined && result === undefined)) {
    throw new Error('the judge reported an error instead of an answer')
  }
  return structured_output === undefined ? (result ?? '') : JSON.stringify(structured_output)
}

/** Claude may exit with an error after it printed its result: the cost and the budget stop count. */
export function readAeroJudgeFailure(
  error: unknown,
  report: (usd: number | undefined) => void
): unknown {
  if (error instanceof AeroJudgeExitError) {
    try {
      readAeroJudgeEnvelope(error.stdout, report)
    } catch (failure) {
      return failure instanceof AeroJudgeBudgetError ? failure : error
    }
  }
  return error
}

/** The judge of a repo, configured as in `.nya/config.toml`, `.nya/config.local.toml` or the user's file. */
export async function resolveAeroNyaJudge(
  root: string,
  options: AeroJudgeExecutionOptions & { quotaBound?: boolean; spend?: AeroJudgeSpend } = {}
): Promise<AeroNyaJudge> {
  const { timeoutSeconds, judge } = await readAeroNyaJudgeSettings(root)
  if (!options.quotaBound) {
    return createAeroJudge(judge, timeoutSeconds, AERO_NYA_FINDINGS_SCHEMA, options)
  }
  if (judge.judge !== 'claude' || judge.command.length > 0) {
    throw new Error(
      'Aero autonomy can measure only the built-in Claude NYA judge; other judge providers need their own quota binding'
    )
  }
  // Settings `env` or `apiKeyHelper` could bill another provider than the measured subscription.
  const command = [...resolveAeroNyaJudgeSetup(judge).command, '--setting-sources', '']
  const ask = (extra: string[]) =>
    createAeroJudge(
      { ...judge, command: [...command, ...extra] },
      timeoutSeconds,
      AERO_NYA_FINDINGS_SCHEMA,
      options
    )
  const { spend } = options
  return spend
    ? (prompt) =>
        spend(async (maxUsd, report) => {
          const judge = ask(['--output-format', 'json', '--max-budget-usd', maxUsd.toFixed(4)])
          const stdout = await judge(prompt).catch((error: unknown) => {
            throw readAeroJudgeFailure(error, report)
          })
          return readAeroJudgeEnvelope(stdout, report)
        })
    : ask([])
}
