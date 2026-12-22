// What a triage an agent asks for may spend: the user's Stop, this project's grant, the weekly and
// temporary ceilings and the credit windows, read from the app's private folder every time.
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  aeroAutonomyRepoKey,
  openAeroAutonomyDirectory,
  readAeroAutonomyControl
} from '../../main/aero/autonomy/aero-autonomy-store'
import { aeroSubscriptionClaudeEnv } from '../../main/aero/autonomy/aero-claude-child-env'
import { readAeroPublishedUsage } from '../../main/aero/autonomy/aero-published-usage'
import { aeroPathKey } from '../../main/aero/data-store/aero-data-store-file'
import {
  aeroAutonomyCeiling,
  aeroAutonomyCredit,
  type AeroAutonomyControl
} from '../../shared/aero/aero-autonomy-control'
import { AeroKanbanError } from '../../shared/aero/aero-kanban-tables'
import type { AeroKanbanTriageAdmission, AeroKanbanTriageGrant } from './aero-kanban-triage-run'
import { takeAeroAgentTriage } from './aero-kanban-triage-spend'
import { withAeroAgentTriageSlot } from './aero-knowledge-lock'

const ASK_THE_USER = 'the user can still press Triage on the card'

async function readControl(directory: string): Promise<AeroAutonomyControl | undefined> {
  return readAeroAutonomyControl(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return undefined
    }
    throw error
  })
}

/** The grant of this project now; unreadable controls count as Stop. */
export async function currentAeroTriageGrant(
  directory: string | undefined,
  repo: string
): Promise<AeroKanbanTriageGrant> {
  const control = directory ? await readControl(directory).catch(() => undefined) : undefined
  return {
    level: control?.grants[aeroAutonomyRepoKey(repo)] ?? 'off',
    stopped: control?.stop.engaged ?? true
  }
}

/** Refuses, with the reason, a triage the user's controls do not pay for. */
export async function admitAeroAgentTriage(
  directory: string | undefined,
  repo: string,
  now: number
): Promise<AeroKanbanTriageAdmission> {
  if (directory === undefined) {
    throw new AeroKanbanError(
      'this caller cannot read the autonomy controls, so no card is triaged'
    )
  }
  const control = await readControl(directory)
  if (control?.stop.engaged) {
    throw new AeroKanbanError('the user stopped all Aero autonomy, so no card is triaged')
  }
  if (!control || (control.grants[aeroAutonomyRepoKey(repo)] ?? 'off') === 'off') {
    throw new AeroKanbanError(
      "a triage spends the user's AI credit and this project has no grant for it: ask the user to press Triage on the card, or to set this project to Suggest or higher in Aero's Autonomy settings"
    )
  }
  if (aeroAutonomyCeiling(control.budget, now) === null) {
    throw new AeroKanbanError(
      `no weekly autonomy budget is set, so no card is triaged; ${ASK_THE_USER}`
    )
  }
  const usage = await readAeroPublishedUsage(directory, now)
  const { reasons } = aeroAutonomyCredit(control, usage.reading, now)
  if (reasons.length > 0) {
    throw new AeroKanbanError(`no card is triaged now: ${reasons.join('; ')}. ${ASK_THE_USER}`)
  }
  // the judge must spend from the very account whose quota was just checked
  const env = aeroSubscriptionClaudeEnv(process.env)
  if (aeroPathKey(usage.configDir) !== aeroPathKey(join(homedir(), '.claude'))) {
    env.CLAUDE_CONFIG_DIR = usage.configDir
  }
  const { reading, updatedAt } = usage
  return {
    env,
    charge: async () => {
      // `aeroAutonomyCredit` refused an unknown reading; this only tells the types so
      if (!reading.known || updatedAt === undefined) {
        throw new AeroKanbanError('Claude usage is unknown, so no card is triaged')
      }
      await takeAeroAgentTriage(directory, { accountId: reading.accountId, updatedAt })
    }
  }
}

/** Runs `task` as the only triage agents have in this profile, so none spends on a reading blind to it. */
export async function withAeroAgentTriageTurn<T>(
  directory: string | undefined,
  repo: string,
  now: number,
  task: () => Promise<T>
): Promise<T> {
  // refused before anything is written to the user's profile; asked again once the turn is held
  await admitAeroAgentTriage(directory, repo, now)
  if (directory === undefined) {
    return task()
  }
  const { root } = await openAeroAutonomyDirectory(directory)
  return withAeroAgentTriageSlot(root, task)
}
