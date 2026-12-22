import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { readString, readTables } from '../../../shared/aero/aero-kanban-tables'
import { isAeroTomlTable } from '../../../shared/aero/aero-toml-document-writer'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { readGuardedFile } from '../aero-workspace-files'

const ACTIVE = ['starting', 'running', 'verifying', 'publishing', 'stopping']
const Receipt = lazyZodSchema(() =>
  z.object({ state: z.string(), source: z.string(), board: z.string(), card: z.string() })
)

/** Per run directory, interrupted runs this process knows of; deleting `active.lock` forgets none. */
const interrupted = new Map<string, Set<string>>()

async function isCardStillRunning(receipt: z.infer<typeof Receipt>, run: string): Promise<boolean> {
  const document = await createAeroKanbanStore(receipt.source)
    .read(receipt.board)
    .catch(() => null)
  const card =
    document && readTables(document.tree, 'card').find((c) => readString(c, 'id') === receipt.card)
  return (
    card !== null &&
    card !== undefined &&
    isAeroTomlTable(card.autopilot_run) &&
    readString(card.autopilot_run, 'id') === run &&
    ACTIVE.includes(readString(card.autopilot_run, 'state'))
  )
}

/** Runs of an earlier app session that never ended, by their receipt and their card. */
async function findInterrupted(root: string): Promise<Set<string>> {
  const found = new Set<string>()
  for (const name of await readdir(root).catch(() => [])) {
    if (!z.uuid().safeParse(name).success) {
      continue
    }
    const reading = await readGuardedFile(root, join(root, name, 'run.json')).catch(() => null)
    if (reading?.status !== 'read') {
      continue
    }
    try {
      const receipt = Receipt.parse(JSON.parse(reading.text))
      if (ACTIVE.includes(receipt.state) && (await isCardStillRunning(receipt, name))) {
        found.add(name)
      }
    } catch {
      // A receipt that says nothing is no evidence of a run.
    }
  }
  return found
}

export async function interruptedAeroRuns(root: string): Promise<Set<string>> {
  const known = interrupted.get(root)
  if (known) {
    return known
  }
  const found = await findInterrupted(root)
  const current = interrupted.get(root) ?? found
  interrupted.set(root, current)
  return current
}

export async function noteInterruptedAeroRun(root: string, run: string): Promise<void> {
  ;(await interruptedAeroRuns(root)).add(run)
}

export async function settleInterruptedAeroRun(root: string, run: string): Promise<void> {
  ;(await interruptedAeroRuns(root)).delete(run)
}
