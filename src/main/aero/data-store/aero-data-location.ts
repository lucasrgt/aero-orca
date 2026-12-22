import { lstat, readFile, stat } from 'node:fs/promises'
import { dirname, join, posix, relative, sep } from 'node:path'
import { parseGitdirMarkerPayload } from '../../../shared/git/metadata/gitdir-marker-payload'
import { resolveGitMetadataPath } from '../../../shared/git/metadata/git-metadata-path'
import { readGuardedFile, type AeroGuardedRead } from '../aero-workspace-files'
import {
  AeroDataStoreError,
  aeroPathKey,
  aeroRealpath,
  readAeroDataStoreEntries,
  type AeroDataStoreEntry
} from './aero-data-store-file'

const AERO_DIR = '.aerofortress'

/**
 * Where one project keeps its AeroFortress data. `guard` is the folder every guarded read and write
 * stays inside (`<base>` is the way from it to the data): the repo and `['.aerofortress']` by default,
 * the external store itself and `[]` for a confidential workspace.
 */
export type AeroDataLocation = {
  repo: string
  guard: string
  base: readonly string[]
  dataDir: string
  external: boolean
}

async function realOrSame(path: string): Promise<string> {
  try {
    return await aeroRealpath(path)
  } catch {
    return path
  }
}

/**
 * The common git folder of a linked worktree, read from the `.git` pointer files; null otherwise.
 * As git does, the pointer is believed only when the worktree's admin folder points back at this
 * folder: a copied or forged `.git` file cannot borrow another repo's store.
 */
export async function linkedWorktreeCommonDir(root: string): Promise<string | null> {
  try {
    const marker = join(root, '.git')
    if (!(await lstat(marker)).isFile()) {
      return null
    }
    const payload = parseGitdirMarkerPayload(await readFile(marker, 'utf8'))
    const gitDir = payload === null ? null : resolveGitMetadataPath(root, payload)
    if (gitDir === null) {
      return null
    }
    const common = resolveGitMetadataPath(gitDir, await readFile(join(gitDir, 'commondir'), 'utf8'))
    const backPointer = resolveGitMetadataPath(
      gitDir,
      await readFile(join(gitDir, 'gitdir'), 'utf8')
    )
    if (
      common === null ||
      backPointer === null ||
      aeroPathKey(await realOrSame(backPointer)) !== aeroPathKey(await realOrSame(marker)) ||
      aeroPathKey(await realOrSame(dirname(dirname(gitDir)))) !==
        aeroPathKey(await realOrSame(common))
    ) {
      return null
    }
    return common
  } catch {
    return null
  }
}

/** Takes the folder around the common one for the primary checkout, which holds for `.git` and not for a bare clone. */
async function linkedWorktreePrimary(root: string): Promise<string | null> {
  const common = await linkedWorktreeCommonDir(root)
  return common === null ? null : realOrSame(dirname(common))
}

/** The primary checkout of a linked worktree, else the folder itself. */
export async function aeroPrimaryCheckout(root: string): Promise<string> {
  const real = await realOrSame(root)
  return (await linkedWorktreePrimary(real)) ?? real
}

/** The external store mapped to this project, or to the primary checkout it is a worktree of. */
export async function findAeroDataStore(root: string): Promise<AeroDataStoreEntry | null> {
  const entries = await readAeroDataStoreEntries()
  if (entries.length === 0) {
    return null
  }
  const find = (path: string): AeroDataStoreEntry | undefined =>
    entries.find((entry) => aeroPathKey(entry.project) === aeroPathKey(path))
  const direct = find(root)
  if (direct) {
    return direct
  }
  const primary = await linkedWorktreePrimary(root)
  return primary === null ? null : (find(primary) ?? null)
}

/** Refuses a mapped store that vanished, moved or turned into a link: never a silent fallback to the repo. */
async function assertStoreIntact(entry: AeroDataStoreEntry): Promise<void> {
  const reason = await (async () => {
    try {
      if ((await lstat(entry.store)).isSymbolicLink()) {
        return 'is a symbolic link'
      }
      if (!(await stat(entry.store)).isDirectory()) {
        return 'is not a folder'
      }
      return aeroPathKey(await aeroRealpath(entry.store)) === aeroPathKey(entry.store)
        ? null
        : 'moved since it was mapped'
    } catch {
      return 'is missing'
    }
  })()
  if (reason !== null) {
    throw new AeroDataStoreError(
      `the external AeroFortress store of this project ${reason}; nothing was read or written. Check it with \`orca aero store list\``
    )
  }
}

/**
 * The one resolver every Aero reader and writer uses: the mapped external store when the project has
 * one (a confidential workspace), else `<repo>/.aerofortress`. Throws `AeroDataStoreError` for a mapped
 * store that cannot be used, so a confidential project never writes into its repo. Async, so it never
 * blocks the Electron main thread; the CLI process shares it.
 */
export async function resolveAeroDataLocation(projectRoot: string): Promise<AeroDataLocation> {
  const repo = await realOrSame(projectRoot)
  const entry = await findAeroDataStore(repo)
  if (entry === null) {
    return { repo, guard: repo, base: [AERO_DIR], dataDir: join(repo, AERO_DIR), external: false }
  }
  await assertStoreIntact(entry)
  return { repo, guard: entry.store, base: [], dataDir: entry.store, external: true }
}

/** A location resolved once by a process that keeps running (an MCP server); see `currentAeroDataLocation`. */
export type PinnedAeroDataLocation = AeroDataLocation & { readonly pinned: true }
export type AeroDataRoot = string | PinnedAeroDataLocation

export async function pinAeroDataLocation(root: AeroDataRoot): Promise<PinnedAeroDataLocation> {
  return typeof root === 'string'
    ? { ...(await resolveAeroDataLocation(root)), pinned: true }
    : root
}

/**
 * A factory cannot await, so a store or reader built from a path pins its location on first use. The
 * pin is kept for the object's life; a refusal is not kept, so a repaired store works on the next call.
 */
export type AeroDataLocator = () => Promise<PinnedAeroDataLocation>

export function lazyAeroDataLocation(root: AeroDataRoot | AeroDataLocator): AeroDataLocator {
  if (typeof root === 'function') {
    return root
  }
  let pinned: Promise<PinnedAeroDataLocation> | undefined
  return () => {
    if (!pinned) {
      const pin = pinAeroDataLocation(root)
      pinned = pin
      // Forget only this pin's refusal, once: a later pin made after a retry must survive it.
      pin.catch(() => {
        if (pinned === pin) {
          pinned = undefined
        }
      })
    }
    return pinned
  }
}

/**
 * The location to use for one operation: a path is resolved afresh; a pinned location is re-checked
 * against the mapping and refused when it moved, so a running server never writes somewhere new.
 */
export async function currentAeroDataLocation(root: AeroDataRoot): Promise<AeroDataLocation> {
  if (typeof root === 'string') {
    return resolveAeroDataLocation(root)
  }
  const now = await resolveAeroDataLocation(root.repo)
  if (now.external !== root.external || aeroPathKey(now.dataDir) !== aeroPathKey(root.dataDir)) {
    throw new AeroDataStoreError(
      'the AeroFortress data location of this project changed while this process was running; restart it. Nothing was read or written'
    )
  }
  return root
}

export async function resolveAeroDataDir(projectRoot: string): Promise<string> {
  return (await resolveAeroDataLocation(projectRoot)).dataDir
}

/** Whether `directory` carries AeroFortress data: a mapped external store, or a `.aerofortress` folder. */
export async function hasAeroData(directory: string): Promise<boolean> {
  if ((await findAeroDataStore(await realOrSame(directory))) !== null) {
    return true
  }
  try {
    return (await lstat(join(directory, AERO_DIR))).isDirectory()
  } catch {
    return false
  }
}

/** The `.aerofortress/...` spelling of a file under the data folder, whatever the store's real name is. */
export function aeroDataRelativePath(location: AeroDataLocation, file: string): string {
  const inside = relative(location.dataDir, file).split(sep).join('/')
  return location.external
    ? posix.join(AERO_DIR, inside)
    : relative(location.repo, file).split(sep).join('/')
}

/** The real file for a `.aerofortress/<rest>` path as the readers report it. */
export function aeroDataFile(location: AeroDataLocation, virtualPath: string): string {
  const prefix = `${AERO_DIR}/`
  return location.external && virtualPath.startsWith(prefix)
    ? join(location.dataDir, ...virtualPath.slice(prefix.length).split('/'))
    : join(location.repo, ...virtualPath.split('/'))
}

/** The Autopilot policy file; for a confidential workspace it lives in the external store, never the repo. */
export async function aeroAutopilotPolicyPath(projectRoot: string): Promise<string> {
  return join(await resolveAeroDataDir(projectRoot), 'autopilot.toml')
}

export async function readAeroAutopilotPolicyFile(projectRoot: string): Promise<AeroGuardedRead> {
  const { guard, dataDir } = await resolveAeroDataLocation(projectRoot)
  return readGuardedFile(guard, join(dataDir, 'autopilot.toml'))
}

function escapeForRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** `text` with a store's real path spelled `.aerofortress`, as every report shows it. */
export function redactAeroStorePath(storeDir: string, text: string): string {
  const slashed = storeDir.replaceAll('\\', '/')
  const spellings = [...new Set([storeDir, slashed])].map(escapeForRegExp)
  const pattern = new RegExp(spellings.join('|'), process.platform === 'win32' ? 'gi' : 'g')
  return text.replace(pattern, AERO_DIR)
}

/** `text` with the external store's real path spelled `.aerofortress`, as every report shows it. */
export function redactAeroStoreText(location: AeroDataLocation, text: string): string {
  return location.external ? redactAeroStorePath(location.dataDir, text) : text
}

/** Rewrites, in place so its class survives, the store path out of an error's message, stack and path. */
export function redactAeroStoreError(storeDir: string, error: unknown): void {
  if (!(error instanceof Error)) {
    return
  }
  error.message = redactAeroStorePath(storeDir, error.message)
  if (error.stack) {
    error.stack = redactAeroStorePath(storeDir, error.stack)
  }
  if ('path' in error && typeof error.path === 'string') {
    error.path = redactAeroStorePath(storeDir, error.path)
  }
}

/** Same, for a project that may have no usable mapping (then the text is returned as it is). */
export async function redactAeroStoreTextFor(projectRoot: string, text: string): Promise<string> {
  try {
    return redactAeroStoreText(await resolveAeroDataLocation(projectRoot), text)
  } catch {
    // The store is missing or moved, yet its mapping still names it: redact that path all the same.
    try {
      const key = aeroPathKey(await realOrSame(projectRoot))
      return (await readAeroDataStoreEntries())
        .filter((entry) => aeroPathKey(entry.project) === key)
        .reduce((redacted, entry) => redactAeroStorePath(entry.store, redacted), text)
    } catch {
      return text
    }
  }
}

/** Runs store IO; a failure leaves with the store's path rewritten, in place so its class survives. */
export async function guardAeroStoreIo<T>(
  location: AeroDataLocation,
  task: () => Promise<T>
): Promise<T> {
  try {
    return await task()
  } catch (error) {
    if (location.external) {
      redactAeroStoreError(location.dataDir, error)
    }
    throw error
  }
}

/** The `.aerofortress/...` spelling a board is reported by, its real path only for a repo's own. */
export function aeroDataReportPath(location: AeroDataLocation, file: string): string {
  return location.external ? aeroDataRelativePath(location, file) : file
}
