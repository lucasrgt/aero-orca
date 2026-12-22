import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import {
  AERO_INBOX_SET_ASIDE_KIND,
  ackAeroInboxNotes,
  depositAeroInboxNote,
  parseAeroInboxFile,
  type AeroInboxDeposit,
  type AeroInboxFile,
  type AeroInboxListing,
  type AeroInboxNote
} from '../../../shared/aero/aero-inbox'
import { withAeroInboxLock } from '../../../cli/aero/aero-knowledge-lock'
import { isWindowsRefusal, sleep } from '../../../cli/aero/aero-lock-file'
import { durableWriteTempPath, writeFileDurable } from '../../filesystem/durable-file-write'
import { linkedWorktreeCommonDir } from '../data-store/aero-data-location'
import { aeroPathKey, aeroRealpath, aeroUserDataPath } from '../data-store/aero-data-store-file'

const READ_TRIES = 5
const READ_DELAY_MS = 40

type AeroInboxLocation = { directory: string; key: string; file: string; project: string }

/** Personal data of this profile, never the repo's: one file per project, keyed by its real path. */
export function aeroInboxDirectory(userData: string = aeroUserDataPath()): string {
  return join(userData, 'aero-inbox')
}

/** Linked worktrees share the inbox of their primary checkout, or of their bare clone: never of the folder it sits in. */
async function projectOf(root: string): Promise<string> {
  const real = await aeroRealpath(root).catch(() => root)
  const common = await linkedWorktreeCommonDir(real)
  if (common === null) {
    return real
  }
  const project = basename(common) === '.git' ? dirname(common) : common
  return aeroRealpath(project).catch(() => project)
}

async function locate(root: string, userData?: string): Promise<AeroInboxLocation> {
  const project = await projectOf(root)
  const key = createHash('sha256').update(aeroPathKey(project)).digest('hex').slice(0, 32)
  const directory = aeroInboxDirectory(userData)
  return { directory, key, file: join(directory, `${key}.json`), project }
}

/** Null when there is none yet; `unreadable` when the file is not an inbox. */
export async function readAeroInboxFile(
  file: string
): Promise<AeroInboxFile | 'unreadable' | null> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return parseAeroInboxFile(await readFile(file, 'utf8')) ?? 'unreadable'
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return null
      }
      if (!isWindowsRefusal(error) || attempt >= READ_TRIES) {
        throw error
      }
      await sleep(READ_DELAY_MS)
    }
  }
}

export async function listAeroInbox(root: string, userData?: string): Promise<AeroInboxListing> {
  const { file } = await locate(root, userData)
  const current = await readAeroInboxFile(file).catch(() => 'unreadable' as const)
  return current === 'unreadable'
    ? { notes: [], unreadable: true }
    : { notes: current?.notes ?? [], unreadable: false }
}

/** A damaged file, or a newer version's, is copied aside before a fresh one replaces it, and a note says so. */
async function setAside(file: string, notes: AeroInboxNote[]): Promise<AeroInboxNote[]> {
  const at = Date.now()
  const aside = `${file}.${at}.unreadable`
  await copyFile(file, aside, constants.COPYFILE_EXCL)
  return depositAeroInboxNote(
    notes,
    {
      source: 'Aero Orca',
      kind: AERO_INBOX_SET_ASIDE_KIND,
      priority: 'high',
      summary: 'Earlier notes could not be read and were set aside',
      body: aside
    },
    { id: randomUUID(), at }
  ).notes
}

async function change<T extends { notes: AeroInboxNote[] }>(
  root: string,
  userData: string | undefined,
  task: (notes: AeroInboxNote[]) => T
): Promise<T & AeroInboxListing> {
  const { directory, key, file, project } = await locate(root, userData)
  return withAeroInboxLock(directory, key, async () => {
    const current = await readAeroInboxFile(file)
    const before = current === null || current === 'unreadable' ? [] : current.notes
    const next = task(before)
    if (JSON.stringify(next.notes) === JSON.stringify(before)) {
      return { ...next, unreadable: current === 'unreadable' }
    }
    const notes = current === 'unreadable' ? await setAside(file, next.notes) : next.notes
    const contents: AeroInboxFile = { schema: 1, project, notes }
    await writeFileDurable(durableWriteTempPath(file), file, `${JSON.stringify(contents)}\n`, 0o600)
    return { ...next, notes, unreadable: false }
  })
}

/**
 * Leaves a note for the user and returns its id; nothing is interrupted and no chat receives it. Null
 * when the inbox is full of unread notes that matter more, so this one was not kept.
 */
export async function depositAeroInbox(
  root: string,
  deposit: AeroInboxDeposit,
  userData?: string
): Promise<string | null> {
  const { id } = await change(root, userData, (notes) =>
    depositAeroInboxNote(notes, deposit, { id: randomUUID(), at: Date.now() })
  )
  return id
}

export async function ackAeroInbox(
  root: string,
  ids: readonly string[] | 'all',
  userData?: string
): Promise<AeroInboxListing> {
  const { notes, unreadable } = await change(root, userData, (current) => ({
    notes: ackAeroInboxNotes(current, ids)
  }))
  return { notes, unreadable }
}
