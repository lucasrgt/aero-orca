import { createHash, randomUUID } from 'node:crypto'
import { readFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import {
  ackAeroInboxNotes,
  depositAeroInboxNote,
  parseAeroInboxFile,
  type AeroInboxDeposit,
  type AeroInboxFile,
  type AeroInboxNote
} from '../../../shared/aero/aero-inbox'
import { withAeroInboxLock } from '../../../cli/aero/aero-knowledge-lock'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import { linkedWorktreePrimary } from '../data-store/aero-data-location'
import { aeroPathKey, aeroRealpath, aeroUserDataPath } from '../data-store/aero-data-store-file'

type AeroInboxLocation = { directory: string; key: string; file: string; project: string }

/** Personal data of this profile, never the repo's: one file per project, keyed by its real path. */
export function aeroInboxDirectory(userData: string = aeroUserDataPath()): string {
  return join(userData, 'aero-inbox')
}

/** A linked worktree shares its primary checkout's inbox, as it shares its boards. */
async function locate(root: string, userData?: string): Promise<AeroInboxLocation> {
  const real = await aeroRealpath(root).catch(() => root)
  const project = (await linkedWorktreePrimary(real)) ?? real
  const key = createHash('sha256').update(aeroPathKey(project)).digest('hex').slice(0, 32)
  const directory = aeroInboxDirectory(userData)
  return { directory, key, file: join(directory, `${key}.json`), project }
}

/** Null when there is none yet; `unreadable` when the file is not an inbox. */
export async function readAeroInboxFile(
  file: string
): Promise<AeroInboxFile | 'unreadable' | null> {
  let raw: string
  try {
    raw = await readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null
    }
    throw error
  }
  return parseAeroInboxFile(raw) ?? 'unreadable'
}

export async function listAeroInbox(root: string, userData?: string): Promise<AeroInboxNote[]> {
  const file = await readAeroInboxFile((await locate(root, userData)).file)
  return file === null || file === 'unreadable' ? [] : file.notes
}

async function change<T extends { notes: AeroInboxNote[] }>(
  root: string,
  userData: string | undefined,
  task: (notes: AeroInboxNote[]) => T
): Promise<T> {
  const { directory, key, file, project } = await locate(root, userData)
  return withAeroInboxLock(directory, key, async () => {
    const current = await readAeroInboxFile(file)
    const notes = current === null || current === 'unreadable' ? [] : current.notes
    const next = task(notes)
    if (JSON.stringify(next.notes) === JSON.stringify(notes)) {
      return next
    }
    if (current === 'unreadable') {
      // A newer version may still read it: keep it beside the fresh one.
      await rename(file, `${file}.${Date.now()}.unreadable`)
    }
    const contents: AeroInboxFile = { schema: 1, project, notes: next.notes }
    await writePluginFileAtomically(file, `${JSON.stringify(contents)}\n`, { mode: 0o600 })
    return next
  })
}

/** Leaves a note for the user and returns its id; nothing is interrupted and no chat receives it. */
export async function depositAeroInbox(
  root: string,
  deposit: AeroInboxDeposit,
  userData?: string
): Promise<string> {
  const { id } = await change(root, userData, (notes) =>
    depositAeroInboxNote(notes, deposit, { id: randomUUID(), at: Date.now() })
  )
  return id
}

export async function ackAeroInbox(
  root: string,
  ids: readonly string[] | 'all',
  userData?: string
): Promise<AeroInboxNote[]> {
  const { notes } = await change(root, userData, (current) => ({
    notes: ackAeroInboxNotes(current, ids)
  }))
  return notes
}
