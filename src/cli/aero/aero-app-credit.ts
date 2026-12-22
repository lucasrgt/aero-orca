import type { AeroAgentCredit } from '../../shared/aero/aero-agent-credit'
import { AeroKanbanError } from '../../shared/aero/aero-kanban-tables'
import { RuntimeClient } from '../runtime/client'
import { RuntimeClientError } from '../runtime/connection/types'

const TIMEOUT_MS = 15_000

/** The controls the running app holds in memory. The saved file is a proposal and never pays. */
export async function askAeroAppCredit(repo: string, charge?: true): Promise<AeroAgentCredit> {
  // null, null: this machine's app, whatever remote environment the shell selects
  const client = new RuntimeClient(undefined, TIMEOUT_MS, null, null)
  let credit: AeroAgentCredit
  try {
    credit = (await client.call<AeroAgentCredit>('aero.agentCredit', { repo, charge })).result
  } catch (error) {
    const reason = error instanceof RuntimeClientError ? error.message : String(error)
    throw new AeroKanbanError(
      `Aero Orca did not confirm that this may spend, so no card is triaged; open the app (${reason})`
    )
  }
  if (!credit.armed && !credit.control.stop.engaged) {
    throw new AeroKanbanError(
      'Aero autonomy is paused since the app started, so no card is triaged; ask the user to resume it in the main window'
    )
  }
  return credit
}
