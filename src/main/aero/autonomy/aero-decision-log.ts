import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import { readGuardedFile } from '../aero-workspace-files'
import { openAeroAutonomyDirectory, writeAeroArchivedJson } from './aero-autonomy-store'
import { AeroDecisionEntry, AeroDecisionLog } from '../../../shared/aero/aero-decisions'

type DecisionLog = { version: 1; entries: AeroDecisionEntry[] }
type AeroDecisionRecord = Omit<AeroDecisionEntry, 'id' | 'at' | 'reopenedAt'>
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

/**
 * Every change rereads the file under its lock and rewrites it atomically; a bad file is never
 * replaced. When the change cannot be saved, `rollback` reverses what `change` already did.
 */
async function changeLog<T>(
  dataDirectory: string,
  change: (log: DecisionLog) => Promise<T>,
  rollback?: (result: T) => Promise<void>
): Promise<T> {
  const directory = await openAeroAutonomyDirectory(dataDirectory)
  return withFileTransactionLock(join(directory.root, 'decisions'), async () => {
    await directory.assertRoot()
    const log = await readLog(directory.parent)
    const result = await change(log)
    try {
      await writeAeroArchivedJson(
        directory,
        'decisions',
        'decisions',
        log.entries,
        KEPT_AFTER_ARCHIVE,
        () => JSON.stringify(AeroDecisionLog.parse(log), null, 2)
      )
    } catch (error) {
      if (!rollback) {
        throw error
      }
      await rollback(result)
      throw new Error(
        `The decision was undone because it could not be logged: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error }
      )
    }
    return result
  })
}

/**
 * Appends the decision `act` returns. `act` runs under the log's lock after the log was read, so a
 * damaged log refuses the decision before its effect, and two decisions on one request serialize.
 * If the entry cannot be saved, `rollback` reverses the effect `act` applied.
 */
export function recordAeroDecision(
  dataDirectory: string,
  act: (entries: readonly AeroDecisionEntry[]) => Promise<AeroDecisionRecord>,
  rollback?: (record: AeroDecisionRecord) => Promise<void>,
  at = new Date()
): Promise<AeroDecisionEntry> {
  return changeLog(
    dataDirectory,
    async (log) => {
      const record = await act(log.entries)
      const entry = AeroDecisionEntry.safeParse({
        ...record,
        id: randomUUID(),
        at: at.toISOString()
      })
      if (!entry.success) {
        await rollback?.(record)
        throw entry.error
      }
      log.entries.push(entry.data)
      return entry.data
    },
    rollback
  )
}

export function appendAeroDecision(
  dataDirectory: string,
  record: AeroDecisionRecord,
  at = new Date()
): Promise<AeroDecisionEntry> {
  return recordAeroDecision(dataDirectory, async () => record, undefined, at)
}

/** Settles a `pending` entry: applied with its final choice and comment, or failed with the reason. */
export function settleAeroDecision(
  dataDirectory: string,
  id: string,
  outcome: { choice: string; comment: string } | { failed: string }
): Promise<AeroDecisionEntry> {
  return changeLog(dataDirectory, async (log) => {
    const entry = log.entries.find((candidate) => candidate.id === id)
    if (!entry || entry.status !== 'pending') {
      throw new Error('That decision is not waiting to be settled')
    }
    if ('failed' in outcome) {
      entry.status = 'failed'
      entry.error = outcome.failed.slice(0, 4000)
    } else {
      delete entry.status
      entry.choice = outcome.choice
      entry.comment = outcome.comment
    }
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
