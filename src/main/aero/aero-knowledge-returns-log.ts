import { createHash } from 'node:crypto'
import { appendFile, mkdir, readdir, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  AERO_RETURNS_KEEP_DAYS,
  AERO_RETURNS_MAX_IDS,
  AERO_RETURNS_WINDOW_DAYS,
  aeroReturnsDay,
  parseAeroReturnsEvents,
  summarizeAeroReturns,
  type AeroKnowledgeReturns,
  type AeroReturnsEvent
} from '../../shared/aero/aero-knowledge-returns'
import { aeroPrimaryCheckout } from './data-store/aero-data-location'
import { aeroPathKey, aeroUserDataPath } from './data-store/aero-data-store-file'
import { readGuardedFile } from './aero-workspace-files'

const DAY_MS = 24 * 60 * 60_000
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/

/** Hashed: the project's path, and a confidential one above all, never becomes a file name. */
async function projectFolder(root: string, userData: string): Promise<string> {
  const project = aeroPathKey(await aeroPrimaryCheckout(root))
  const name = createHash('sha256').update(project).digest('hex').slice(0, 24)
  return join(userData, 'aero-knowledge-returns', name)
}

type NewEvent = AeroReturnsEvent extends infer E
  ? E extends unknown
    ? Omit<E, 'at'>
    : never
  : never

/**
 * Adds one line to today's file. Each event is a single append, so the many short-lived agent
 * processes need no lock and never lose each other's lines. Never throws: a tool must not fail for it.
 */
export async function recordAeroReturn(
  root: string,
  event: NewEvent,
  userData: string = aeroUserDataPath(),
  now: number = Date.now()
): Promise<void> {
  try {
    const folder = await projectFolder(root, userData)
    const line = `${JSON.stringify({ ...event, at: now, ids: event.ids.slice(0, AERO_RETURNS_MAX_IDS) })}\n`
    const file = join(folder, `${aeroReturnsDay(now)}.jsonl`)
    await mkdir(folder, { recursive: true, mode: 0o700 })
    await appendFile(file, line, { encoding: 'utf8', mode: 0o600 })
  } catch {
    // A mirror that could not be written says nothing about the notes.
  }
}

/** What the last two weeks say; files past their keep are dropped on the way. */
export async function readAeroReturns(
  root: string,
  userData: string = aeroUserDataPath(),
  now: number = Date.now()
): Promise<AeroKnowledgeReturns> {
  const folder = await projectFolder(root, userData)
  const names = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return []
    }
    throw error
  })
  const days = names.flatMap((name) => {
    const day = DAY_FILE.exec(name)?.[1]
    return day ? [{ day, file: join(folder, name) }] : []
  })
  const expired = aeroReturnsDay(now - AERO_RETURNS_KEEP_DAYS * DAY_MS)
  const wanted = aeroReturnsDay(now - 2 * AERO_RETURNS_WINDOW_DAYS * DAY_MS)
  const guard = days.length > 0 ? await realpath(userData) : userData
  const events: AeroReturnsEvent[] = []
  for (const { day, file } of days) {
    if (day < expired) {
      await rm(file, { force: true }).catch(() => undefined)
    } else if (day >= wanted) {
      const reading = await readGuardedFile(guard, file)
      if (reading.status === 'read') {
        events.push(...parseAeroReturnsEvents(reading.text))
      }
    }
  }
  return summarizeAeroReturns(events, now)
}
