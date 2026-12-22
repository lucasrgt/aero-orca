import { createHash, randomBytes } from 'node:crypto'
import { lstat, mkdir, open, readFile, unlink } from 'node:fs/promises'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { probeDirectory } from '../../main/aero/aero-workspace-files'
import {
  currentAeroDataLocation,
  type AeroDataRoot
} from '../../main/aero/data-store/aero-data-location'
import { isReusedAeroPid, ownAeroProcessStart } from '../../main/aero/aero-process-start'
import { prepareAeroGitLockDirectory, prepareAeroNyaLockDirectory } from './aero-nya-lock-directory'

const ACQUIRE_TIMEOUT_MS = 5000
/** A holder that is provably alive (same host) or unverifiable (another host) is trusted this long. */
const HOLDER_LIMIT_MS = 120_000
/** A lock file with unreadable content is a writer between create and fill; give it this long. */
const UNREADABLE_LIMIT_MS = 30_000
/** The break lock guards one unlink; a crashed breaker must not wedge everyone for longer. */
const BREAK_LIMIT_MS = 10_000
const FIRST_DELAY_MS = 15
const MAX_DELAY_MS = 250
/** A triage waits minutes for its judge; its live holder is never given up on, whatever the age. */
const TRIAGE_LIMIT_MS = 10 * 60_000
const SETTLE_TRIES = 4
const SETTLE_DELAY_MS = 25

type LockContent = {
  hostname: string
  pid: number
  at: number
  token: string
  startedAt?: number | null
}

export type AeroKnowledgeLockOptions = { timeoutMs?: number }

/** Which directory holds the lock (`prepare` makes it fit to use and returns it) and under which names. */
type AeroLockTarget = {
  prepare: (root: AeroDataRoot) => Promise<string>
  lockFile: string
  breakFile: string
  subject: string
  busy?: string
  /** A paid task: only a holder on another host, or whose pid was reused, is given up on by age. */
  paid?: boolean
}

const KNOWLEDGE_LOCK: AeroLockTarget = {
  prepare: ensureKnowledgeLockDirectory,
  lockFile: '.knowledge.lock',
  breakFile: '.knowledge.lock.break',
  subject: 'the knowledge network'
}

// Under the git dir, never the work tree: a lock file there would show up as an untracked file.
const NYA_SCARS_LOCK: AeroLockTarget = {
  prepare: (root) => prepareAeroNyaLockDirectory(typeof root === 'string' ? root : root.repo),
  lockFile: 'scars.lock',
  breakFile: 'scars.lock.break',
  subject: 'the NYA scars'
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException).code
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM means the process exists but belongs to someone else.
    return errorCode(error) === 'EPERM'
  }
}

async function readLock(
  path: string
): Promise<{ raw: string; content: LockContent | null } | null> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return null
    }
    throw error
  }
  try {
    const parsed = JSON.parse(raw) as Partial<LockContent>
    const valid =
      typeof parsed.hostname === 'string' &&
      Number.isInteger(parsed.pid) &&
      typeof parsed.at === 'number'
    return { raw, content: valid ? (parsed as LockContent) : null }
  } catch {
    return { raw, content: null }
  }
}

/** Age of the lock file by its mtime: one filesystem clock, so no holder/waiter clock skew. */
async function fileAgeMs(path: string): Promise<number | null> {
  const entry = await lstat(path).catch(() => null)
  return entry === null ? null : Date.now() - entry.mtimeMs
}

/**
 * A same-host lock is stale once its pid is gone (at once) or it outlived the holder limit. A lock
 * from another host (or WSL versus Windows) cannot be probed by pid, so only its age counts, read
 * from the file's mtime. Unreadable content is judged by age alone. A live same-host holder of a `paid`
 * lock keeps it, since the computer may have slept meanwhile, unless its pid is now another process's.
 */
async function isStale(
  path: string,
  held: { content: LockContent | null },
  limitMs: number = HOLDER_LIMIT_MS,
  paid = false
): Promise<boolean> {
  const age = await fileAgeMs(path)
  if (age === null) {
    return false
  }
  if (!held.content) {
    return age > Math.min(limitMs, UNREADABLE_LIMIT_MS)
  }
  const { pid, startedAt } = held.content
  const isLocal = held.content.hostname === hostname()
  if (isLocal && !isProcessAlive(pid)) {
    return true
  }
  return age > limitMs && (!paid || !isLocal || (await isReusedAeroPid(pid, startedAt)))
}

async function ensureKnowledgeLockDirectory(root: AeroDataRoot): Promise<string> {
  const { guard, dataDir: directory } = await currentAeroDataLocation(root)
  let probed = await probeDirectory(guard, directory)
  if (probed.status === 'missing') {
    await mkdir(directory).catch((error: unknown) => {
      if (errorCode(error) !== 'EEXIST') {
        throw error
      }
    })
    probed = await probeDirectory(guard, directory)
  }
  if (probed.status !== 'ok') {
    throw new Error(
      `.aerofortress cannot be written to: ${probed.status === 'skipped' ? probed.reason : 'missing'}`
    )
  }
  return directory
}

async function tryCreate(path: string, token: string, startedAt?: number | null): Promise<boolean> {
  let handle
  try {
    handle = await open(path, 'wx')
  } catch (error) {
    if (errorCode(error) === 'EEXIST') {
      return false
    }
    throw error
  }
  try {
    const content: LockContent = {
      hostname: hostname(),
      pid: process.pid,
      at: Date.now(),
      token,
      startedAt
    }
    await handle.writeFile(JSON.stringify(content), 'utf8')
    await handle.close()
  } catch (error) {
    // Never leave an empty or half-written lock behind that would block everyone until it ages out.
    await handle.close().catch(() => {})
    await unlink(path).catch(() => {})
    throw error
  }
  return true
}

/** Windows refuses for a moment to open a file that is being deleted, so that is read again. */
async function readSettledLock(path: string): ReturnType<typeof readLock> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await readLock(path)
    } catch (error) {
      const code = errorCode(error)
      if ((code !== 'EPERM' && code !== 'EBUSY') || attempt >= SETTLE_TRIES) {
        throw error
      }
      await sleep(SETTLE_DELAY_MS)
    }
  }
}

async function release(path: string, token: string): Promise<void> {
  const held = await readSettledLock(path).catch(() => null)
  // Never remove a lock another process broke and took over in the meantime.
  if (held?.content?.token !== token) {
    return
  }
  for (let attempt = 1; attempt <= SETTLE_TRIES; attempt += 1) {
    const removed = await unlink(path).then(
      () => true,
      (error: unknown) => errorCode(error) === 'ENOENT'
    )
    if (removed) {
      return
    }
    await sleep(SETTLE_DELAY_MS)
  }
}

/**
 * Removes a lock judged stale, serialised by a short-lived break lock so two waiters can never
 * both break it and then both hold it. Only the break lock's holder unlinks, and only after
 * re-reading the lock and finding the very same stale content. Returns whether it held the break
 * lock (false means another breaker is busy, so the caller should back off).
 */
async function breakStale(
  path: string,
  breakPath: string,
  token: string,
  stale: { raw: string },
  limitMs?: number,
  paid?: boolean
): Promise<boolean> {
  if (!(await tryCreate(breakPath, token))) {
    // A crashed breaker's lock expires; a live one is simply waited out.
    const holder = await readSettledLock(breakPath)
    if (holder && (await isStale(breakPath, holder, BREAK_LIMIT_MS))) {
      const again = await readSettledLock(breakPath)
      if (again?.raw === holder.raw) {
        await unlink(breakPath).catch(() => {})
      }
    }
    return false
  }
  try {
    const current = await readSettledLock(path)
    if (current && current.raw === stale.raw && (await isStale(path, current, limitMs, paid))) {
      await unlink(path).catch(() => {})
    }
  } finally {
    await release(breakPath, token)
  }
  return true
}

/**
 * Runs `task` while holding the lock file of `target`, so two processes never interleave a
 * read-modify-write on the same repo. The lock is an exclusive-create file holding the host name,
 * pid and a timestamp. A waiter retries with backoff for about five seconds. It breaks a lock held
 * by a dead pid on this host at once, and any other lock only after two minutes (judged by the
 * file's mtime, so another machine's clock never matters). Breaking goes through the break file.
 * Released in `finally`.
 */
async function withAeroLock<T>(
  root: AeroDataRoot,
  target: AeroLockTarget,
  task: () => Promise<T>,
  options: AeroKnowledgeLockOptions
): Promise<T> {
  const directory = await target.prepare(root)
  const path = join(directory, target.lockFile)
  const breakPath = join(directory, target.breakFile)
  const token = randomBytes(8).toString('hex')
  const limitMs = target.paid ? TRIAGE_LIMIT_MS : undefined
  const startedAt = target.paid ? await ownAeroProcessStart() : undefined
  const deadline = Date.now() + (options.timeoutMs ?? ACQUIRE_TIMEOUT_MS)
  let delay = FIRST_DELAY_MS
  while (!(await tryCreate(path, token, startedAt))) {
    const held = await readSettledLock(path)
    if (held && (await isStale(path, held, limitMs, target.paid))) {
      // Retry at once only after actually going through the break; a busy break lock means wait.
      if (
        (await breakStale(path, breakPath, token, held, limitMs, target.paid)) &&
        Date.now() < deadline
      ) {
        continue
      }
    }
    if (Date.now() >= deadline) {
      if (target.busy !== undefined) {
        throw new Error(target.busy)
      }
      const holder = held?.content ? ` (pid ${held.content.pid} on ${held.content.hostname})` : ''
      throw new Error(`${target.subject} is locked by another process${holder}; try again`)
    }
    await sleep(delay + Math.floor(Math.random() * delay))
    delay = Math.min(delay * 2, MAX_DELAY_MS)
  }
  try {
    return await task()
  } finally {
    await release(path, token)
  }
}

/** Serialises writers of `.aerofortress/` (`.knowledge.lock`), one `orca aero mcp` per agent. */
export function withAeroKnowledgeLock<T>(
  root: AeroDataRoot,
  task: () => Promise<T>,
  options: AeroKnowledgeLockOptions = {}
): Promise<T> {
  return withAeroLock(root, KNOWLEDGE_LOCK, task, options)
}

/** Serialises writers of `.nya/scars` (`aero-nya/scars.lock` in the git dir); `.nya` must already exist. */
export function withAeroNyaScarsLock<T>(
  root: string,
  task: () => Promise<T>,
  options: AeroKnowledgeLockOptions = {}
): Promise<T> {
  return withAeroLock(root, NYA_SCARS_LOCK, task, options)
}

/**
 * Holds the one triage a card may have at a time, across the app and every `orca aero mcp`, so two
 * processes never pay for the same answer. The claim lives in the git dir (the data folder of a
 * project without git), never where `git status` would show it for minutes.
 */
export function withAeroKanbanTriageClaim<T>(
  repo: string,
  card: { stem: string; id: string },
  task: () => Promise<T>,
  options: AeroKnowledgeLockOptions = {}
): Promise<T> {
  const key = createHash('sha256').update(`${card.stem}\0${card.id}`).digest('hex').slice(0, 24)
  const target: AeroLockTarget = {
    prepare: async () =>
      (await prepareAeroGitLockDirectory(repo)) ?? ensureKnowledgeLockDirectory(repo),
    lockFile: `.triage-${key}.lock`,
    breakFile: `.triage-${key}.lock.break`,
    subject: 'this triage',
    busy: 'a triage of this card is already running',
    paid: true
  }
  return withAeroLock(repo, target, task, { timeoutMs: options.timeoutMs ?? 1000 })
}

/** Holds the one triage agents may have at a time in a profile, whatever its card and project. */
export function withAeroAgentTriageSlot<T>(
  autonomyDirectory: string,
  task: () => Promise<T>
): Promise<T> {
  const target: AeroLockTarget = {
    prepare: async () => autonomyDirectory,
    lockFile: '.agent-triage.lock',
    breakFile: '.agent-triage.lock.break',
    subject: 'this triage',
    busy: 'another triage an agent asked for is running; try again when it ends',
    paid: true
  }
  return withAeroLock(autonomyDirectory, target, task, { timeoutMs: 1000 })
}
