import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import { openAeroAutonomyDirectory } from '../autonomy/aero-autonomy-store'
import { writeGuardedAeroAuthorityFile } from '../autonomy/aero-authority-guard'
import { readAeroAuthorityFile } from '../autonomy/aero-authority-memory'

/** A start that failed before spending anything may be tried again after this. */
export const AERO_DISPATCH_RETRY_MS = 15 * 60_000
const KEEP = 1000

const Start = lazyZodSchema(() =>
  z.strictObject({
    id: z.uuid(),
    source: z.string(),
    board: z.string(),
    card: z.string(),
    title: z.string(),
    fingerprint: z.string(),
    /** What the grant and the policy allowed at the start; a merge trusts this, not the run receipt. */
    levelCap: z.enum(['pr', 'merge']),
    at: z.string(),
    state: z.enum(['claimed', 'started', 'refused']),
    reason: z.string(),
    run: z.string().optional()
  })
)
const Merge = lazyZodSchema(() =>
  z.strictObject({
    run: z.uuid(),
    source: z.string(),
    card: z.string(),
    title: z.string(),
    /** Time observed waiting; sleep and closed hours do not count against the limit. */
    waitedMs: z.number().finite().nonnegative(),
    seenAt: z.number().finite(),
    /** When this app marked the draft ready. */
    readyAt: z.number().finite().optional(),
    /** When the pull request was first seen out of draft, whoever marked it ready. */
    openSince: z.number().finite().optional(),
    /** The checks listed at the last look out of draft. */
    checks: z.string().optional(),
    attempts: z.number().int().nonnegative(),
    state: z.enum(['waiting', 'stopped', 'merged']),
    reason: z.string(),
    at: z.string()
  })
)
const Ledger = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(1),
    starts: z.array(Start),
    merges: z.array(Merge)
  })
)
export type AeroDispatchLedger = z.infer<typeof Ledger>
export type AeroDispatchStartRecord = z.infer<typeof Start>
export type AeroDispatchMergeRecord = z.infer<typeof Merge>

/** A damaged ledger is an error, never an empty one: it is what stops a second start of a card. */
export async function readAeroDispatchLedger(dataDirectory: string): Promise<AeroDispatchLedger> {
  const { root } = await openAeroAutonomyDirectory(dataDirectory)
  const reading = await readAeroAuthorityFile(root, 'dispatch')
  if (reading.status === 'missing') {
    return { version: 1, starts: [], merges: [] }
  }
  if (reading.status !== 'read') {
    throw new Error('The automatic run record cannot be read')
  }
  return Ledger.parse(JSON.parse(reading.text))
}

async function change<T>(
  dataDirectory: string,
  apply: (ledger: AeroDispatchLedger) => T
): Promise<T> {
  const { root, assertRoot } = await openAeroAutonomyDirectory(dataDirectory)
  return withFileTransactionLock(join(root, 'dispatch'), async () => {
    const ledger = await readAeroDispatchLedger(dataDirectory)
    const result = apply(ledger)
    ledger.starts = ledger.starts.slice(-KEEP)
    ledger.merges = ledger.merges.slice(-KEEP)
    await assertRoot()
    await writeGuardedAeroAuthorityFile(root, 'dispatch', JSON.stringify(ledger, null, 2))
    return result
  })
}

type StartKey = Pick<AeroDispatchStartRecord, 'source' | 'board' | 'card' | 'fingerprint'>

/** Why the dispatcher may not start this exact card text, or undefined. */
export function aeroDispatchStartBlock(
  ledger: AeroDispatchLedger,
  key: StartKey,
  now: number
): 'ran' | 'cooldown' | undefined {
  const previous = ledger.starts.find(
    (start) =>
      start.source === key.source &&
      start.board === key.board &&
      start.card === key.card &&
      start.fingerprint === key.fingerprint
  )
  if (!previous) {
    return undefined
  }
  if (previous.state !== 'refused') {
    return 'ran'
  }
  return now - Date.parse(previous.at) < AERO_DISPATCH_RETRY_MS ? 'cooldown' : undefined
}

/**
 * Records the start before anything runs. A crash leaves it `claimed`, which reads as already run: the
 * worst case is a card the owner starts by hand, never a second run. Returns null when taken.
 */
export function claimAeroDispatchStart(
  dataDirectory: string,
  start: StartKey & Pick<AeroDispatchStartRecord, 'title' | 'levelCap'>,
  now: number
): Promise<string | null> {
  return change(dataDirectory, (ledger) => {
    if (aeroDispatchStartBlock(ledger, start, now)) {
      return null
    }
    ledger.starts = ledger.starts.filter(
      (entry) =>
        entry.source !== start.source ||
        entry.board !== start.board ||
        entry.card !== start.card ||
        entry.fingerprint !== start.fingerprint
    )
    const id = randomUUID()
    ledger.starts.push({
      ...start,
      id,
      at: new Date(now).toISOString(),
      state: 'claimed',
      reason: ''
    })
    return id
  })
}

export function settleAeroDispatchStart(
  dataDirectory: string,
  id: string,
  result: { run: string } | { refused: string }
): Promise<void> {
  return change(dataDirectory, (ledger) => {
    const entry = ledger.starts.find((start) => start.id === id)
    if (!entry || entry.state !== 'claimed') {
      return
    }
    if ('run' in result) {
      entry.state = 'started'
      entry.run = result.run
    } else {
      entry.state = 'refused'
      entry.reason = result.refused.slice(0, 2000)
    }
  })
}

export function recordAeroDispatchMerge(
  dataDirectory: string,
  record: AeroDispatchMergeRecord
): Promise<void> {
  return change(dataDirectory, (ledger) => {
    ledger.merges = [...ledger.merges.filter((merge) => merge.run !== record.run), record]
  })
}
