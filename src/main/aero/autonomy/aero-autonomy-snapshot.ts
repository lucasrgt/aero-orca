import { aeroAutonomyRepoKey, isAeroAutonomyArmed } from './aero-autonomy-store'
import { aeroAutonomyRuntime, currentAeroAutonomyControl } from './aero-autonomy-runtime'
import {
  aeroClaudeWeeklyReading,
  aeroAutonomyFreeCeiling,
  aeroAutonomyPace,
  decideAeroAutonomyStart
} from '../../../shared/aero/aero-autonomy-control'
import { currentAeroClaudeBinding } from './aero-claude-binding'
import type { AeroAutonomyReading } from '../../../shared/aero/aero-autonomy-control'
import { readAeroAutopilotPolicyFile } from '../data-store/aero-data-location'
import { parseAeroAutopilotPolicy } from '../../../shared/aero/aero-autopilot-policy'
import type { AeroAutonomySnapshot } from '../../../shared/aero/aero-autonomy-panel'

/** The controls, verified weekly reading and start decision for a project root ('' for none). */
export async function readAeroAutonomySnapshot(
  root: string,
  refresh = false
): Promise<AeroAutonomySnapshot> {
  const runtime = aeroAutonomyRuntime(),
    control = await currentAeroAutonomyControl()
  if (refresh) {
    runtime.rateLimits.requestUsageReading('claude', { notWithinMs: 60_000 })
  }
  const limits = await runtime.rateLimits.getState()
  let reading: AeroAutonomyReading
  try {
    const current = await currentAeroClaudeBinding(runtime.rateLimits)
    current.assertReading(limits.claude)
    const expected =
      current.binding.route === 'account' && current.binding.accountId
        ? current.binding.accountId
        : { key: current.binding.key, system: true as const }
    reading = aeroClaudeWeeklyReading(limits.claude, Date.now(), expected)
  } catch (error) {
    reading = { known: false, reason: error instanceof Error ? error.message : String(error) }
  }
  const policy = root ? await readAeroAutopilotPolicyFile(root) : { status: 'missing' }
  const level =
    policy.status === 'read' && 'text' in policy
      ? parseAeroAutopilotPolicy(String(policy.text)).level
      : 'off'
  const key = aeroAutonomyRepoKey(root)
  const now = Date.now()
  return {
    pace: aeroAutonomyPace(control, reading, now),
    freeCeiling: aeroAutonomyFreeCeiling(control, now),
    control,
    paused: !(await isAeroAutonomyArmed(runtime.dataDirectory)),
    reading,
    ...(reading.known && limits.claude?.session
      ? { sessionPct: limits.claude.session.usedPercent }
      : {}),
    grant: control.grants[key] ?? 'off',
    decision: decideAeroAutonomyStart({
      control,
      reading,
      repoKey: key,
      policyLevel: level,
      cardCap: 'pr',
      now
    })
  }
}
