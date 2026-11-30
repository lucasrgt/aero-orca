import { hostname } from 'node:os'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { resolveAeroKanbanRoot } from '../../../cli/aero/aero-kanban-root'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { readString, readTables, setKnownKey } from '../../../shared/aero/aero-kanban-tables'
import { aeroKanbanKeyOrder } from '../../../shared/aero/aero-kanban-schema'
import { slugifyAeroKanban } from '../../../shared/aero/aero-kanban-identifiers'
import { isAeroTomlTable } from '../../../shared/aero/aero-toml-document-writer'
import { aeroTomlToJson } from '../../../shared/aero/aero-kanban-view'
import { recoverAeroAutopilotSlot, readAeroAutopilotRunReceipt } from './aero-autopilot-run-store'
import { reconcileAeroAutopilotDelivery } from './aero-autopilot-delivery'
import { reserveAeroAutopilotStart } from './aero-autopilot-run'

export async function recoverAeroAutopilotRun(
  given: unknown,
  authorize: (path: string) => Promise<string>,
  dataDirectory: string
) {
  const release = reserveAeroAutopilotStart()
  try {
    const input = z
      .strictObject({
        path: z.string().refine(isAbsolute),
        board: z.string(),
        card: z.string(),
        id: z.uuid()
      })
      .parse(given)
    const source = await authorize(await resolveAeroKanbanRoot(await authorize(input.path)))
    const store = createAeroKanbanStore(source)
    const stem = slugifyAeroKanban(input.board)
    const document = await store.read(stem)
    const card =
      document &&
      readTables(document.tree, 'card').find((entry) => readString(entry, 'id') === input.card)
    const run = card?.autopilot_run
    if (
      !card ||
      !isAeroTomlTable(run) ||
      readString(run, 'id') !== input.id ||
      readString(run, 'owner_host') !== hostname() ||
      typeof run.owner_pid !== 'bigint'
    ) {
      throw new Error('This interrupted run has no verifiable local owner')
    }
    if (
      !['starting', 'running', 'verifying', 'publishing', 'stopping'].includes(
        readString(run, 'state')
      )
    ) {
      throw new Error('This Autopilot run is already terminal and cannot be recovered')
    }
    const original = JSON.stringify(aeroTomlToJson(run))
    const pid = Number(run.owner_pid)
    if (!Number.isSafeInteger(pid) || pid < 1) {
      throw new Error('The interrupted run has an invalid owner')
    }
    if (pid !== process.pid) {
      try {
        process.kill(pid, 0)
        throw new Error('The previous Autopilot process is still active')
      } catch (error) {
        if (!(error instanceof Error) || !('code' in error) || error.code !== 'ESRCH') {
          throw error
        }
      }
    }
    const delivery =
      readString(run, 'state') === 'publishing'
        ? await reconcileAeroAutopilotDelivery(
            source,
            await readAeroAutopilotRunReceipt(dataDirectory, input.id)
          )
        : {
            state: 'failed',
            pr: readString(run, 'pr'),
            reason:
              'The previous run was interrupted. Review the card before approving another run.'
          }
    await recoverAeroAutopilotSlot(dataDirectory, input.id)
    await store.transact({ required: [stem] }, (boards) => {
      const currentBoard = boards.get(stem)
      const current =
        currentBoard &&
        readTables(currentBoard.tree, 'card').find(
          (entry) => readString(entry, 'id') === input.card
        )
      if (
        !current ||
        !isAeroTomlTable(current.autopilot_run) ||
        JSON.stringify(aeroTomlToJson(current.autopilot_run)) !== original
      ) {
        throw new Error('The interrupted run changed during recovery')
      }
      setKnownKey(
        current,
        'autopilot_run',
        {
          ...run,
          ...delivery
        },
        aeroKanbanKeyOrder('card')
      )
      return { changed: [stem], result: null }
    })
    return source
  } finally {
    release()
  }
}
