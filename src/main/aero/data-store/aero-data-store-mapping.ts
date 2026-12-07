import { lstat, mkdir, stat } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { runProcess } from '@orca/process-host'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import {
  aeroDataStoresPath,
  aeroUserDataPath,
  aeroPathKey,
  aeroRealpath,
  AeroDataStoreError,
  readAeroDataStoreEntries,
  renderAeroDataStores,
  type AeroDataStoreEntry
} from './aero-data-store-file'

const GIT_TIMEOUT_MS = 30_000

function isInside(parent: string, child: string): boolean {
  const inside = relative(aeroPathKey(parent), aeroPathKey(child))
  return inside === '' || (!inside.startsWith('..') && !isAbsolute(inside))
}

type GitRun = { ran: boolean; code: number | null; stdout: string; stderr: string }

async function git(folder: string, args: string[]): Promise<GitRun> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    // The stderr text is matched below, so git must not translate it.
    LC_ALL: 'C',
    LANG: 'C',
    LANGUAGE: ''
  }
  delete env.GIT_DIR
  delete env.GIT_WORK_TREE
  const result = await runProcess({
    program: 'git',
    args: ['-C', folder, ...args],
    env,
    timeoutMs: GIT_TIMEOUT_MS,
    maxOutputBytes: 1024 * 1024
  }).catch(() => null)
  return {
    ran: result !== null && !result.timedOut,
    code: result?.code ?? null,
    stdout: result?.stdout ?? '',
    stderr: result?.stderr ?? ''
  }
}

const GIT_UNCHECKED =
  'git could not check whether the store is inside a repository (git missing, timed out, or refused the folder, e.g. dubious ownership); fix git and try again'

/**
 * A store in another repo's work tree is only safe when that repo ignores it and tracks nothing in it.
 * A store that is itself a repository is a private vault and fine. When git cannot answer, the store is
 * refused: only a plain "not a git repository" lets it through.
 */
async function assertNotTrackedByGit(store: string): Promise<void> {
  const top = await git(store, ['rev-parse', '--show-toplevel'])
  if (!top.ran) {
    throw new AeroDataStoreError(GIT_UNCHECKED)
  }
  if (top.code !== 0) {
    if (/not a git repository/i.test(top.stderr)) {
      return
    }
    throw new AeroDataStoreError(GIT_UNCHECKED)
  }
  const repo = await aeroRealpath(top.stdout.trim())
  const path = relative(repo, store).replaceAll('\\', '/')
  if (path === '') {
    return
  }
  const ignored = await git(repo, ['check-ignore', '-q', '--', path])
  const tracked = await git(repo, ['ls-files', '--', path])
  // check-ignore: 0 ignored, 1 not ignored, anything else an error.
  if (
    !ignored.ran ||
    !tracked.ran ||
    (ignored.code !== 0 && ignored.code !== 1) ||
    tracked.code !== 0
  ) {
    throw new AeroDataStoreError(GIT_UNCHECKED)
  }
  if (ignored.code !== 0 || tracked.stdout.trim() !== '') {
    throw new AeroDataStoreError(
      'the store is inside another git repository and is not ignored by it; a confidential store must live outside every repo (or in an ignored folder)'
    )
  }
}

/** The real paths of a valid mapping, or an error naming the rule that failed (never the store path). */
export async function validateAeroDataStore(
  projectPath: string,
  storePath: string
): Promise<AeroDataStoreEntry> {
  if (!isAbsolute(projectPath) || !isAbsolute(storePath)) {
    throw new AeroDataStoreError('the project and the store must be absolute paths')
  }
  const project = await aeroRealpath(projectPath).catch(() => null)
  if (project === null || !(await stat(project)).isDirectory()) {
    throw new AeroDataStoreError('the project folder does not exist')
  }
  const entry = await lstat(storePath).catch(() => null)
  if (entry === null || entry.isSymbolicLink() || !entry.isDirectory()) {
    throw new AeroDataStoreError('the store must be an existing folder, not a link')
  }
  const store = await aeroRealpath(storePath)
  if (isInside(project, store) || isInside(store, project)) {
    throw new AeroDataStoreError('the store and the project folder must not contain each other')
  }
  await assertNotTrackedByGit(store)
  return { project, store }
}

/** Writes the mapping of a profile folder (the import builds a fresh one); every pair is already validated. */
export function replaceAeroDataStoreEntries(
  entries: readonly AeroDataStoreEntry[],
  userData: string
): Promise<void> {
  const keys = new Set(entries.map((entry) => aeroPathKey(entry.project)))
  return changeEntries(
    (known) => [...known.filter((entry) => !keys.has(aeroPathKey(entry.project))), ...entries],
    userData
  )
}

async function changeEntries(
  change: (entries: AeroDataStoreEntry[]) => AeroDataStoreEntry[],
  userData?: string
): Promise<void> {
  const file = aeroDataStoresPath(userData)
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  await withFileTransactionLock(file, async () => {
    const next = change(await readAeroDataStoreEntries(userData))
    await writePluginFileAtomically(file, renderAeroDataStores(next), { mode: 0o600 })
  })
}

/** Maps a project folder to its external store, replacing an earlier mapping of the same project. */
export async function setAeroDataStore(
  projectPath: string,
  storePath: string,
  userData?: string
): Promise<AeroDataStoreEntry> {
  const entry = await validateAeroDataStore(resolve(projectPath), resolve(storePath))
  await changeEntries(
    (entries) => [
      ...entries.filter((known) => aeroPathKey(known.project) !== aeroPathKey(entry.project)),
      entry
    ],
    userData
  )
  return entry
}

/** Maps several projects at once (the import); one invalid mapping refuses all of them. */
export async function setAeroDataStores(
  pairs: readonly { project: string; store: string }[],
  userData?: string
): Promise<AeroDataStoreEntry[]> {
  const entries: AeroDataStoreEntry[] = []
  for (const pair of pairs) {
    entries.push(await validateAeroDataStore(resolve(pair.project), resolve(pair.store)))
  }
  await replaceAeroDataStoreEntries(entries, userData ?? aeroUserDataPath())
  return entries
}

/** Forgets a project's mapping; the store itself is never touched. Returns whether one existed. */
export async function clearAeroDataStore(projectPath: string, userData?: string): Promise<boolean> {
  const project = await aeroRealpath(projectPath).catch(() => resolve(projectPath))
  let removed = false
  await changeEntries((entries) => {
    const kept = entries.filter((entry) => aeroPathKey(entry.project) !== aeroPathKey(project))
    removed = kept.length !== entries.length
    return kept
  }, userData)
  return removed
}

export type AeroDataStoreStatus = { project: string; store: string; status: 'ok' | 'unavailable' }

export async function listAeroDataStores(userData?: string): Promise<AeroDataStoreStatus[]> {
  return Promise.all(
    (await readAeroDataStoreEntries(userData)).map(async (entry) => ({
      ...entry,
      status: (await stat(entry.store).then(
        (found) => found.isDirectory(),
        () => false
      ))
        ? ('ok' as const)
        : ('unavailable' as const)
    }))
  )
}
