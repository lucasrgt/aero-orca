// How many triages agents took from one published usage reading. The reading can be minutes old, so what
// they spend since does not show in it; the count is on disk because every agent has its own process.
import { join } from 'node:path'
import { z } from 'zod'
import { readGuardedFile } from '../../main/aero/aero-workspace-files'
import { openAeroAutonomyDirectory } from '../../main/aero/autonomy/aero-autonomy-store'
import { writeAeroPrivateJson } from '../../main/aero/autonomy/aero-published-usage'
import { AeroKanbanError } from '../../shared/aero/aero-kanban-tables'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'

export const AERO_AGENT_TRIAGES_PER_READING = 3
const SPEND_FILE = 'agent-triages.json'
const Spend = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(1),
    accounts: z.record(
      z.string(),
      z.strictObject({ updatedAt: z.number().finite(), count: z.int().nonnegative() })
    )
  })
)

export type AeroTriageReading = { accountId: string; updatedAt: number }

/** Counts one triage against `reading`, or refuses it. Call it while holding the agents' triage slot. */
export async function takeAeroAgentTriage(
  dataDirectory: string,
  { accountId, updatedAt }: AeroTriageReading
): Promise<void> {
  const directory = await openAeroAutonomyDirectory(dataDirectory)
  const file = join(directory.root, SPEND_FILE)
  const read = await readGuardedFile(directory.parent, file)
  let accounts: z.infer<typeof Spend>['accounts'] = {}
  if (read.status !== 'missing') {
    try {
      accounts = Spend.parse(JSON.parse(read.status === 'read' ? read.text : '')).accounts
    } catch {
      throw new AeroKanbanError(
        `the count of triages agents asked for is damaged, so no card is triaged; delete ${file}`
      )
    }
  }
  const known = new Map(Object.entries(accounts))
  const last = known.get(accountId)
  const count = last?.updatedAt === updatedAt ? last.count : 0
  if (count >= AERO_AGENT_TRIAGES_PER_READING) {
    throw new AeroKanbanError(
      `agents already triaged ${count} cards since Claude usage was last read; bring Aero Orca to the front to refresh it, or ask the user to press Triage on the card`
    )
  }
  known.set(accountId, { updatedAt, count: count + 1 })
  await directory.assertRoot()
  await writeAeroPrivateJson(file, { version: 1, accounts: Object.fromEntries(known) })
}
