import { lstat, open, readFile, unlink } from 'node:fs/promises'
import { hostname } from 'node:os'
import { isReusedAeroPid } from '../../main/aero/aero-process-start'

/** A holder that is provably alive (same host) or unverifiable (another host) is trusted this long. */
const HOLDER_LIMIT_MS = 120_000
/** A lock file with unreadable content is a writer between create and fill; give it this long. */
const UNREADABLE_LIMIT_MS = 30_000
/** The break lock guards one unlink; a crashed breaker must not wedge everyone for longer. */
const BREAK_LIMIT_MS = 10_000
const SETTLE_TRIES = 4
const SETTLE_DELAY_MS = 25

type LockContent = {
  hostname: string
  pid: number
  at: number
  token: string
  startedAt?: number | null
}

export function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException).code
}

/** Windows answers so for a moment while a file is being deleted or scanned, and for good without write access. */
export function isWindowsRefusal(error: unknown): boolean {
  return process.platform === 'win32' && /^(EPERM|EACCES|EBUSY)$/.test(errorCode(error) ?? '')
}

export function sleep(ms: number): Promise<void> {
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
export async function isStale(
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

export async function tryCreate(
  path: string,
  token: string,
  startedAt?: number | null
): Promise<'created' | 'held' | 'refused'> {
  let handle
  try {
    handle = await open(path, 'wx')
  } catch (error) {
    if (errorCode(error) === 'EEXIST') {
      return 'held'
    }
    if (isWindowsRefusal(error)) {
      return 'refused'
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
  return 'created'
}

/** Windows refuses for a moment to open a file that is being deleted: read again, then taken as gone. */
export async function readSettledLock(path: string): ReturnType<typeof readLock> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await readLock(path)
    } catch (error) {
      const code = errorCode(error)
      if (attempt >= SETTLE_TRIES && isWindowsRefusal(error)) {
        return null
      }
      if ((code !== 'EPERM' && code !== 'EBUSY') || attempt >= SETTLE_TRIES) {
        throw error
      }
      await sleep(SETTLE_DELAY_MS)
    }
  }
}

export async function release(path: string, token: string): Promise<void> {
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
export async function breakStale(
  path: string,
  breakPath: string,
  token: string,
  stale: { raw: string },
  limitMs?: number,
  paid?: boolean
): Promise<boolean> {
  if ((await tryCreate(breakPath, token)) !== 'created') {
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
