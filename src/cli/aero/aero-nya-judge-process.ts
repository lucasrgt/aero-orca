import type { AeroNyaJudge } from '../../shared/aero/aero-nya-check-audit'
import { AERO_NYA_FINDINGS_SCHEMA } from '../../shared/aero/aero-nya-judge'
import { createAeroJudge } from './aero-judge-process'
import { readAeroNyaJudgeSettings } from './aero-nya-judge-config'

/** The judge of a repo, configured as in `.nya/config.toml`, `.nya/config.local.toml` or the user's file. */
export async function resolveAeroNyaJudge(root: string): Promise<AeroNyaJudge> {
  const { timeoutSeconds, judge } = await readAeroNyaJudgeSettings(root)
  return createAeroJudge(judge, timeoutSeconds, AERO_NYA_FINDINGS_SCHEMA)
}
