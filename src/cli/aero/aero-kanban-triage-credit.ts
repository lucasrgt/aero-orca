// What a triage an agent asks for may spend: the user's Stop, this project's grant, the weekly and
// temporary ceilings and the credit windows, asked of the running app every time.
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  aeroAutonomyRepoKey,
  openAeroAutonomyDirectory
} from '../../main/aero/autonomy/aero-autonomy-store'
import { aeroSubscriptionClaudeEnv } from '../../main/aero/autonomy/aero-claude-child-env'
import { aeroPathKey } from '../../main/aero/data-store/aero-data-store-file'
import { aeroAutonomyCeiling, aeroAutonomyCredit } from '../../shared/aero/aero-autonomy-control'
import {
  AERO_AGENT_TRIAGES_PER_READING,
  type AeroAgentCredit
} from '../../shared/aero/aero-agent-credit'
import { AeroKanbanError } from '../../shared/aero/aero-kanban-tables'
import type { AeroKanbanTriageAdmission, AeroKanbanTriageGrant } from './aero-kanban-triage-run'
import { withAeroAgentTriageSlot } from './aero-knowledge-lock'

/**
 * What the running app answers for a project; refuses when it is closed or not resumed. `charge`
 * counts the triage about to run against the reading.
 */
export type AeroAppCredit = (repo: string, charge?: true) => Promise<AeroAgentCredit>

const ASK_THE_USER = 'the user can still press Triage on the card'

/** The grant of this project now; unreadable controls count as Stop. */
export async function currentAeroTriageGrant(
  askApp: AeroAppCredit | undefined,
  repo: string
): Promise<AeroKanbanTriageGrant> {
  const control = (await askApp?.(repo).catch(() => undefined))?.control
  return {
    level: control?.grants[aeroAutonomyRepoKey(repo)] ?? 'off',
    stopped: control?.stop.engaged ?? true
  }
}

/** Refuses, with the reason, a triage the user's controls do not pay for. */
export async function admitAeroAgentTriage(
  askApp: AeroAppCredit | undefined,
  repo: string,
  now: number
): Promise<AeroKanbanTriageAdmission> {
  if (askApp === undefined) {
    throw new AeroKanbanError(
      'this caller cannot ask the app for the autonomy controls, so no card is triaged'
    )
  }
  const { control, usage } = await askApp(repo)
  if (control.stop.engaged) {
    throw new AeroKanbanError('the user stopped all Aero autonomy, so no card is triaged')
  }
  if ((control.grants[aeroAutonomyRepoKey(repo)] ?? 'off') === 'off') {
    throw new AeroKanbanError(
      "a triage spends the user's AI credit and this project has no grant for it: ask the user to press Triage on the card, or to set this project to Suggest or higher in Aero's Autonomy settings"
    )
  }
  if (aeroAutonomyCeiling(control.budget, now) === null) {
    throw new AeroKanbanError(
      `no weekly autonomy budget is set, so no card is triaged; ${ASK_THE_USER}`
    )
  }
  const { reasons } = aeroAutonomyCredit(control, usage.reading, now)
  if (reasons.length > 0) {
    throw new AeroKanbanError(`no card is triaged now: ${reasons.join('; ')}. ${ASK_THE_USER}`)
  }
  // the judge must spend from the very account whose quota was just checked
  const env = aeroSubscriptionClaudeEnv(process.env)
  if (aeroPathKey(usage.configDir) !== aeroPathKey(join(homedir(), '.claude'))) {
    env.CLAUDE_CONFIG_DIR = usage.configDir
  }
  return {
    env,
    charge: async () => {
      if ((await askApp(repo, true)).charged !== true) {
        throw new AeroKanbanError(
          `agents already triaged ${AERO_AGENT_TRIAGES_PER_READING} cards since Claude usage was last read; bring Aero Orca to the front to refresh it, or ask the user to press Triage on the card`
        )
      }
    }
  }
}

/** Runs `task` as the only triage agents have in this profile, so none spends on a reading blind to it. */
export async function withAeroAgentTriageTurn<T>(
  askApp: AeroAppCredit | undefined,
  directory: string | undefined,
  repo: string,
  now: number,
  task: () => Promise<T>
): Promise<T> {
  // refused before anything is written to the user's profile; asked again once the turn is held
  await admitAeroAgentTriage(askApp, repo, now)
  if (directory === undefined) {
    return task()
  }
  const { root } = await openAeroAutonomyDirectory(directory)
  return withAeroAgentTriageSlot(root, task)
}
