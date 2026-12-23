import { createHash, randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { probeDirectory } from '../../main/aero/aero-workspace-files'
import {
  currentAeroDataLocation,
  type AeroDataRoot
} from '../../main/aero/data-store/aero-data-location'
import { ownAeroProcessStart } from '../../main/aero/aero-process-start'
import {
  breakStale,
  errorCode,
  isStale,
  readSettledLock,
  release,
  sleep,
  tryCreate
} from './aero-lock-file'
import { prepareAeroGitLockDirectory, prepareAeroNyaLockDirectory } from './aero-nya-lock-directory'

const ACQUIRE_TIMEOUT_MS = 5000
/** Notes are left by many processes at once, and one that gives up is a lost note. */
const INBOX_TIMEOUT_MS = 20_000
/** Windows refusing to create a lock nobody holds is a file on its way out, or after this long, no write access. */
const REFUSED_LIMIT_MS = 2000
const FIRST_DELAY_MS = 15
const MAX_DELAY_MS = 250
/** A triage waits minutes for its judge; its live holder is never given up on, whatever the age. */
const TRIAGE_LIMIT_MS = 10 * 60_000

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
  task: (directory: string) => Promise<T>,
  options: AeroKnowledgeLockOptions
): Promise<T> {
  const directory = await target.prepare(root)
  const path = join(directory, target.lockFile)
  const breakPath = join(directory, target.breakFile)
  const token = randomBytes(8).toString('hex')
  const limitMs = target.paid ? TRIAGE_LIMIT_MS : undefined
  const startedAt = target.paid ? await ownAeroProcessStart() : undefined
  const timeoutMs = options.timeoutMs ?? ACQUIRE_TIMEOUT_MS
  const deadline = Date.now() + timeoutMs
  let refusedSince: number | null = null
  let delay = FIRST_DELAY_MS
  for (;;) {
    const attempt = await tryCreate(path, token, startedAt)
    if (attempt === 'created') {
      break
    }
    const held = await readSettledLock(path)
    refusedSince = attempt === 'refused' && !held ? (refusedSince ?? Date.now()) : null
    if (
      refusedSince !== null &&
      Date.now() - refusedSince >= Math.min(REFUSED_LIMIT_MS, timeoutMs / 2)
    ) {
      throw new Error(
        `${target.subject} cannot be written to: Windows refuses new files in its folder`
      )
    }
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
    return await task(directory)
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

/**
 * Holds the publishing of one GitHub issue across every app process of a project, so two never create
 * it twice. It lives in the git dir, shared by the worktrees and unseen by `git status`; `task` gets that
 * folder. A holder that is alive keeps it, however long GitHub takes.
 */
export function withAeroIssueClaim<T>(
  repo: string,
  reference: string,
  task: (directory: string) => Promise<T>
): Promise<T> {
  const target: AeroLockTarget = {
    prepare: async () => {
      const directory = await prepareAeroGitLockDirectory(repo)
      if (directory === undefined) {
        throw new Error('The git folder of this project cannot be read, so no issue was created')
      }
      return directory
    },
    lockFile: `issue-${reference}.lock`,
    breakFile: `issue-${reference}.lock.break`,
    subject: 'this issue',
    busy: 'The issue of this card is already being created',
    paid: true
  }
  return withAeroLock(repo, target, task, { timeoutMs: 1000 })
}

/** Serialises writers of one project's inbox (`<directory>/<key>.lock`), the app and every `orca aero mcp`. */
export function withAeroInboxLock<T>(
  directory: string,
  key: string,
  task: () => Promise<T>,
  options: AeroKnowledgeLockOptions = {}
): Promise<T> {
  const target: AeroLockTarget = {
    prepare: async () => {
      await mkdir(directory, { recursive: true })
      return directory
    },
    lockFile: `${key}.lock`,
    breakFile: `${key}.lock.break`,
    subject: 'the inbox'
  }
  return withAeroLock(directory, target, task, { timeoutMs: INBOX_TIMEOUT_MS, ...options })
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
