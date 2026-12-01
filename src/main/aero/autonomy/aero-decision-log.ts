import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import { AERO_MAX_FILE_BYTES, readGuardedFile } from '../aero-workspace-files'
import { openAeroAutonomyDirectory } from './aero-autonomy-store'
import { AeroDecisionEntry, AeroDecisionLog } from '../../../shared/aero/aero-decisions'

type DecisionLog = { version: 1; entries: AeroDecisionEntry[] }
export type AeroDecisionRecord = Omit<AeroDecisionEntry, 'id' | 'at' | 'reopenedAt'>
const KEPT_AFTER_ARCHIVE = 200

async function readLog(parent: string): Promise<DecisionLog> {
  const reading = await readGuardedFile(parent, join(parent, 'aero-autonomy', 'decisions.json'))
  if (reading.status === 'missing') {
    return { version: 1, entries: [] }
  }
  if (reading.status !== 'read') {
    throw new Error('The Aero decision log is unreadable; repair the private file before deciding')
  }
  try {
    return AeroDecisionLog.parse(JSON.parse(reading.text))
  } catch {
    throw new Error('The Aero decision log is invalid; the existing file has been preserved')
  }
}

export async function readAeroDecisionLog(dataDirectory: string): Promise<AeroDecisionEntry[]> {
  const { parent } = await openAeroAutonomyDirectory(dataDirectory)
  return (await readLog(parent)).entries
}

/** Every change rereads the file under its lock and rewrites it atomically; a bad file is never replaced. */
async function changeLog<T>(
  dataDirectory: string,
  change: (log: DecisionLog) => Promise<T>
): Promise<T> {
  const { parent, root, assertRoot } = await openAeroAutonomyDirectory(dataDirectory)
  return withFileTransactionLock(join(root, 'decisions'), async () => {
    await assertRoot()
    const log = await readLog(parent)
    const result = await change(log)
    let text = JSON.stringify(AeroDecisionLog.parse(log), null, 2)
    // Stay readable under the guarded-read cap: older decisions move to an archive, never away.
    if (Buffer.byteLength(text) > AERO_MAX_FILE_BYTES / 2) {
      const archived = log.entries.splice(0, Math.max(0, log.entries.length - KEPT_AFTER_ARCHIVE))
      await assertRoot()
      await writePluginFileAtomically(
        join(root, `decisions-${Date.now()}-${randomUUID()}.json`),
        JSON.stringify(archived, null, 2),
        { mode: 0o600 }
      )
      text = JSON.stringify(AeroDecisionLog.parse(log), null, 2)
    }
    await assertRoot()
    await writePluginFileAtomically(join(root, 'decisions.json'), text, { mode: 0o600 })
    return result
  })
}

export function appendAeroDecision(
  dataDirectory: string,
  record: AeroDecisionRecord,
  at = new Date()
): Promise<AeroDecisionEntry> {
  const entry = AeroDecisionEntry.parse({ ...record, id: randomUUID(), at: at.toISOString() })
  return changeLog(dataDirectory, async (log) => {
    log.entries.push(entry)
    return entry
  })
}

/** Marks a decision reopened; `undo` reverses its effect first, under the same lock. */
export function reopenAeroDecision(
  dataDirectory: string,
  id: string,
  undo: (entry: AeroDecisionEntry) => Promise<void>,
  at = new Date()
): Promise<AeroDecisionEntry> {
  return changeLog(dataDirectory, async (log) => {
    const entry = log.entries.find((candidate) => candidate.id === id)
    if (!entry) {
      throw new Error('That decision is not in the log')
    }
    if (entry.reopenedAt !== undefined) {
      throw new Error('That decision was already reopened')
    }
    await undo(entry)
    entry.reopenedAt = at.toISOString()
    return entry
  })
}
