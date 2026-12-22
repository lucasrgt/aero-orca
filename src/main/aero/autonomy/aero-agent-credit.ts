import type { AeroAgentCredit } from '../../../shared/aero/aero-agent-credit'
import { currentAeroClaudeBinding } from './aero-claude-binding'
import { aeroAutonomyRuntime, currentAeroAutonomyControl } from './aero-autonomy-runtime'
import { aeroAutonomyRepoKey, isAeroAutonomyArmed } from './aero-autonomy-store'
import { takeAeroAgentTriage } from './aero-agent-triage-count'
import { readAeroClaudeUsage } from './aero-published-usage'

/** This session's controls for one project and the live usage reading, for a tool outside the app. */
export async function readAeroAgentCredit(repo: string, charge = false): Promise<AeroAgentCredit> {
  const { dataDirectory, rateLimits } = aeroAutonomyRuntime()
  const control = await currentAeroAutonomyControl()
  const key = aeroAutonomyRepoKey(repo)
  const grant = control.grants[key]
  const armed = await isAeroAutonomyArmed(dataDirectory)
  const usage = await readAeroClaudeUsage(async () => ({
    ...(await currentAeroClaudeBinding(rateLimits)),
    limits: (await rateLimits.getState()).claude
  }))
  return {
    armed,
    ...(charge ? { charged: armed && takeAeroAgentTriage(usage) } : {}),
    control: { ...control, grants: grant ? { [key]: grant } : {}, dispatch: {} },
    usage
  }
}
