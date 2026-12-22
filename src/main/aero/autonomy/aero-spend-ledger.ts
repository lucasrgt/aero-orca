import { randomUUID } from 'node:crypto'
import { rename } from 'node:fs/promises'
import { join } from 'node:path'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import { readGuardedFile } from '../aero-workspace-files'
import {
  AERO_SPEND_MIN_USD,
  AeroSpendLedger,
  aeroSpendCountedFrom,
  aeroSpendToday,
  aeroSpendWeek,
  decideAeroSpend,
  hasAeroSpendCaps,
  noAeroSpendCaps,
  type AeroSpendCaps,
  type AeroSpendEntry,
  type AeroSpendSnapshot,
  type AeroSpendSurface
} from '../../../shared/aero/aero-spend'
import { aeroSpendOwner, closeDeadAeroSpend } from './aero-spend-owner'
import { AeroAutonomyPause } from './aero-autonomy-runtime'
import { savesAeroSpendCaps } from './aero-owner-mutation'
import {
  isAeroAutonomyArmed,
  mutateAeroAutonomyAsOwner,
  openAeroAutonomyDirectory,
  readAeroAutonomyControl,
  readSavedAeroAutonomyControl
} from './aero-autonomy-store'

const KEEP_MS = 30 * 24 * 60 * 60_000

type Directory = Awaited<ReturnType<typeof openAeroAutonomyDirectory>>
type SpendTarget = { surface: AeroSpendSurface; key: string }

const ledgerPath = (directory: Directory): string => join(directory.root, 'spend.json')

async function readEntries(directory: Directory): Promise<AeroSpendEntry[]> {
  const reading = await readGuardedFile(directory.parent, ledgerPath(directory))
  if (reading.status === 'missing') {
    // Setting the first cap writes the ledger, so with a cap a missing one was taken away.
    const { spend } = await readSavedAeroAutonomyControl(directory.parent)
    if (hasAeroSpendCaps(spend?.caps)) {
      throw new Error("Aero's spend ledger is missing. Reset today's count to start a new one")
    }
    return []
  }
  try {
    if (reading.status === 'read') {
      return closeDeadAeroSpend(AeroSpendLedger.parse(JSON.parse(reading.text)).entries)
    }
  } catch {
    // Reported below, like a file that could not be read.
  }
  // A ledger that cannot be counted must not read as nothing spent.
  throw new Error("Aero's spend ledger is unreadable. Reset today's count to set it aside")
}

/** One read-modify-write at a time, across every Aero process of this profile. */
async function transact<T>(
  dataDirectory: string,
  change: (entries: AeroSpendEntry[], directory: Directory) => Promise<T> | T
): Promise<T> {
  const directory = await openAeroAutonomyDirectory(dataDirectory)
  return withFileTransactionLock(ledgerPath(directory), async () => {
    await directory.assertRoot()
    const cutoff = Date.now() - KEEP_MS
    const entries = (await readEntries(directory)).filter((entry) => entry.at >= cutoff)
    const result = await change(entries, directory)
    await writePluginFileAtomically(
      ledgerPath(directory),
      JSON.stringify({ version: 1, entries }, null, 2),
      { mode: 0o600 }
    )
    return result
  })
}

let settleOpenSpend: () => Promise<void> = async () => {}

/** Runs before every budget decision; it writes what is spent but not on disk yet, or rejects. */
export function beforeAeroSpendDecision(settle: () => Promise<void>): void {
  settleOpenSpend = settle
}

async function decide(directory: Directory, entries: AeroSpendEntry[], target: SpendTarget) {
  const control = await readAeroAutonomyControl(directory.parent)
  if (!(await isAeroAutonomyArmed(directory.parent)) && savesAeroSpendCaps(control)) {
    throw new AeroAutonomyPause(
      'credit-paused',
      'The saved dollar budgets wait for you to resume unattended work'
    )
  }
  const { spend } = control
  const verdict = decideAeroSpend({
    caps: spend?.caps ?? noAeroSpendCaps(),
    resetAt: spend?.resetAt,
    entries,
    now: Date.now(),
    ...target
  })
  if (!verdict.allowed) {
    throw new AeroAutonomyPause('credit-paused', verdict.reason)
  }
  return verdict.remaining
}

/** Refuses early, before a run clones anything; the reservation below is what holds. */
export async function assertAeroSpendAllowed(
  dataDirectory: string,
  target: SpendTarget
): Promise<void> {
  await settleOpenSpend()
  const directory = await openAeroAutonomyDirectory(dataDirectory)
  await decide(directory, await readEntries(directory), target)
}

/** Sets the run's limit aside, lowered to what the budgets still allow, before any token is spent.
 *  `share` is the most of what is left that it may take, from 0 to 1. */
export async function reserveAeroSpend(
  dataDirectory: string,
  target: SpendTarget & { maxUsd: number; share?: number }
): Promise<{ id: string; maxUsd: number }> {
  const { surface, key } = target
  await settleOpenSpend()
  return transact(dataDirectory, async (entries, directory) => {
    const remaining = await decide(directory, entries, { surface, key })
    const maxUsd = Math.max(
      AERO_SPEND_MIN_USD,
      remaining === null ? target.maxUsd : Math.min(target.maxUsd, remaining * (target.share ?? 1))
    )
    const id = randomUUID()
    entries.push({
      id,
      at: Date.now(),
      surface,
      key,
      maxUsd,
      usd: null,
      owner: aeroSpendOwner()
    })
    return { id, maxUsd }
  })
}

/** Replaces a reservation with the reported cost. With none reported, the limit keeps counting. */
export async function settleAeroSpend(
  dataDirectory: string,
  id: string,
  reported: { usd?: number; tokens?: number }
): Promise<void> {
  await transact(dataDirectory, (entries) => {
    const entry = entries.find((candidate) => candidate.id === id)
    if (entry) {
      entry.at = Date.now()
      entry.usd = reported.usd ?? null
      entry.settled = true
      if (reported.tokens !== undefined) {
        entry.tokens = reported.tokens
      }
    }
  })
}

/** Adds spend that is only known afterwards, as a chat turn's: it holds back the next one.
 *  It comes every few seconds, so one entry holds a key's day. */
export async function recordAeroSpend(
  dataDirectory: string,
  { surface, key, usd }: Pick<AeroSpendEntry, 'surface' | 'key'> & { usd: number }
): Promise<void> {
  await transact(dataDirectory, async (entries, directory) => {
    const { spend } = await readAeroAutonomyControl(directory.parent)
    const now = Date.now()
    const from = aeroSpendCountedFrom(now, spend?.resetAt)
    const today = entries.find(
      (entry) =>
        entry.surface === surface && entry.key === key && entry.usd !== null && entry.at >= from
    )
    if (today) {
      today.usd = (today.usd ?? 0) + usd
      today.maxUsd = today.usd
    } else {
      entries.push({ id: randomUUID(), at: now, surface, key, maxUsd: usd, usd, settled: true })
    }
  })
}

/** Drops the reservation of a run whose agent never started. */
export async function releaseAeroSpend(dataDirectory: string, id: string): Promise<void> {
  await transact(dataDirectory, (entries) => {
    const index = entries.findIndex((entry) => entry.id === id)
    if (index !== -1) {
      entries.splice(index, 1)
    }
  })
}

export type AeroSpendRun = {
  /** What the agent may spend: its own limit, or less when the budgets leave less. */
  maxUsd: number
  /** Call right before the agent launches: from here an unknown cost counts at its limit. */
  started: () => void
  report: (cost: { usd?: number; tokens?: number }) => void
}

/** Runs unattended work inside the dollar budgets and records what it cost. */
export async function withAeroSpend<T>(
  dataDirectory: string,
  target: SpendTarget & { maxUsd: number },
  run: (spend: AeroSpendRun) => Promise<T>
): Promise<T> {
  const { id, maxUsd } = await reserveAeroSpend(dataDirectory, target)
  let started = false
  let cost: { usd?: number; tokens?: number } = {}
  try {
    return await run({
      maxUsd,
      started: () => {
        started = true
      },
      report: (reported) => {
        cost = reported
      }
    })
  } finally {
    await (
      started ? settleAeroSpend(dataDirectory, id, cost) : releaseAeroSpend(dataDirectory, id)
    ).catch((error: unknown) => {
      // The reservation still counts at its limit, so a failed write never frees budget.
      console.error('[aero] Recording autonomous spend failed', error)
    })
  }
}

export async function readAeroSpendSnapshot(dataDirectory: string): Promise<AeroSpendSnapshot> {
  const directory = await openAeroAutonomyDirectory(dataDirectory)
  const { spend } = await readAeroAutonomyControl(directory.parent)
  const caps = spend?.caps ?? noAeroSpendCaps()
  const now = Date.now()
  try {
    const entries = await readEntries(directory)
    return {
      caps,
      today: aeroSpendToday(entries, now, spend?.resetAt),
      weekUsd: aeroSpendWeek(entries, now)
    }
  } catch (error) {
    return {
      caps,
      today: aeroSpendToday([], now),
      weekUsd: 0,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

/** Call before the first cap is saved: from then on a missing ledger holds everything back. */
export async function startAeroSpendLedger(dataDirectory: string): Promise<void> {
  const directory = await openAeroAutonomyDirectory(dataDirectory)
  const { spend } = await readSavedAeroAutonomyControl(directory.parent)
  if (!hasAeroSpendCaps(spend?.caps)) {
    await transact(dataDirectory, () => {})
  }
}

export async function setAeroSpendCaps(dataDirectory: string, caps: AeroSpendCaps): Promise<void> {
  await startAeroSpendLedger(dataDirectory)
  await mutateAeroAutonomyAsOwner(dataDirectory, { action: 'spend-caps', caps, note: '' })
}

/** Counts today from now on; an unreadable ledger is set aside, never deleted. */
export async function resetAeroSpend(dataDirectory: string): Promise<void> {
  const directory = await openAeroAutonomyDirectory(dataDirectory)
  const path = ledgerPath(directory)
  await withFileTransactionLock(path, async () => {
    await directory.assertRoot()
    // Damaged controls are reported as such, never taken for a damaged ledger.
    await readSavedAeroAutonomyControl(directory.parent)
    if (await readEntries(directory).catch(() => null)) {
      return
    }
    if ((await readGuardedFile(directory.parent, path)).status !== 'missing') {
      await rename(path, join(directory.root, `spend-unreadable-${Date.now()}.json`))
    }
    await writePluginFileAtomically(path, JSON.stringify({ version: 1, entries: [] }), {
      mode: 0o600
    })
  })
  await mutateAeroAutonomyAsOwner(dataDirectory, { action: 'spend-reset', note: '' })
}
