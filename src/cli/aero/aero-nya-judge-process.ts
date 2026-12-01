import type { AeroNyaJudge } from '../../shared/aero/aero-nya-check-audit'
import { AERO_NYA_FINDINGS_SCHEMA } from '../../shared/aero/aero-nya-judge'
import { resolveAeroNyaJudgeSetup } from '../../shared/aero/aero-nya-judge-command'
import { createAeroJudge, type AeroJudgeExecutionOptions } from './aero-judge-process'
import { readAeroNyaJudgeSettings } from './aero-nya-judge-config'

/** The judge of a repo, configured as in `.nya/config.toml`, `.nya/config.local.toml` or the user's file. */
export async function resolveAeroNyaJudge(
  root: string,
  options: AeroJudgeExecutionOptions & { quotaBound?: boolean } = {}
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
  return createAeroJudge({ ...judge, command }, timeoutSeconds, AERO_NYA_FINDINGS_SCHEMA, options)
}
