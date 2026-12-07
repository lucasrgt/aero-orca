import { lstatSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, posix, relative, sep } from 'node:path'
import { parseGitdirMarkerPayload } from '../../shared/git/metadata/gitdir-marker-payload'
import { resolveGitMetadataPath } from '../../shared/git/metadata/git-metadata-path'
import { readGuardedFile, type AeroGuardedRead } from '../../main/aero/aero-workspace-files'
import {
  AeroDataStoreError,
  aeroPathKey,
  aeroRealpathSync,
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

function realOrSame(path: string): string {
  try {
    return aeroRealpathSync(path)
  } catch {
    return path
  }
}

/**
 * The primary checkout of a linked git worktree, read from the `.git` pointer files; null otherwise.
 * As git does, the pointer is believed only when the worktree's admin folder points back at this
 * folder: a copied or forged `.git` file cannot borrow another repo's store.
 */
function linkedWorktreePrimary(root: string): string | null {
  try {
    const marker = join(root, '.git')
    if (!lstatSync(marker).isFile()) {
      return null
    }
    const payload = parseGitdirMarkerPayload(readFileSync(marker, 'utf8'))
    const gitDir = payload === null ? null : resolveGitMetadataPath(root, payload)
    if (gitDir === null) {
      return null
    }
    const common = resolveGitMetadataPath(gitDir, readFileSync(join(gitDir, 'commondir'), 'utf8'))
    const backPointer = resolveGitMetadataPath(gitDir, readFileSync(join(gitDir, 'gitdir'), 'utf8'))
    if (
      common === null ||
      backPointer === null ||
      aeroPathKey(realOrSame(backPointer)) !== aeroPathKey(realOrSame(marker)) ||
      aeroPathKey(realOrSame(dirname(dirname(gitDir)))) !== aeroPathKey(realOrSame(common))
    ) {
      return null
    }
    return realOrSame(dirname(common))
  } catch {
    return null
  }
}

/** The external store mapped to this project, or to the primary checkout it is a worktree of. */
export function findAeroDataStore(root: string): AeroDataStoreEntry | null {
  const entries = readAeroDataStoreEntries()
  if (entries.length === 0) {
    return null
  }
  const find = (path: string): AeroDataStoreEntry | undefined =>
    entries.find((entry) => aeroPathKey(entry.project) === aeroPathKey(path))
  const direct = find(root)
  if (direct) {
    return direct
  }
  const primary = linkedWorktreePrimary(root)
  return primary === null ? null : (find(primary) ?? null)
}

/** Refuses a mapped store that vanished, moved or turned into a link: never a silent fallback to the repo. */
function assertStoreIntact(entry: AeroDataStoreEntry): void {
  const reason = (() => {
    try {
      if (lstatSync(entry.store).isSymbolicLink()) {
        return 'is a symbolic link'
      }
      if (!statSync(entry.store).isDirectory()) {
        return 'is not a folder'
      }
      return aeroPathKey(aeroRealpathSync(entry.store)) === aeroPathKey(entry.store)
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
 * store that cannot be used, so a confidential project never writes into its repo.
 */
export function resolveAeroDataLocation(projectRoot: string): AeroDataLocation {
  const repo = realOrSame(projectRoot)
  const entry = findAeroDataStore(repo)
  if (entry === null) {
    return { repo, guard: repo, base: [AERO_DIR], dataDir: join(repo, AERO_DIR), external: false }
  }
  assertStoreIntact(entry)
  return { repo, guard: entry.store, base: [], dataDir: entry.store, external: true }
}

/** A location resolved once by a process that keeps running (an MCP server); see `currentAeroDataLocation`. */
export type PinnedAeroDataLocation = AeroDataLocation & { readonly pinned: true }
export type AeroDataRoot = string | PinnedAeroDataLocation

export function pinAeroDataLocation(root: AeroDataRoot): PinnedAeroDataLocation {
  return typeof root === 'string' ? { ...resolveAeroDataLocation(root), pinned: true } : root
}

/**
 * The location to use for one operation: a path is resolved afresh; a pinned location is re-checked
 * against the mapping and refused when it moved, so a running server never writes somewhere new.
 */
export function currentAeroDataLocation(root: AeroDataRoot): AeroDataLocation {
  if (typeof root === 'string') {
    return resolveAeroDataLocation(root)
  }
  const now = resolveAeroDataLocation(root.repo)
  if (now.external !== root.external || aeroPathKey(now.dataDir) !== aeroPathKey(root.dataDir)) {
    throw new AeroDataStoreError(
      'the AeroFortress data location of this project changed while this process was running; restart it. Nothing was read or written'
    )
  }
  return root
}

export function resolveAeroDataDir(projectRoot: string): string {
  return resolveAeroDataLocation(projectRoot).dataDir
}

/** Whether `directory` carries AeroFortress data: a mapped external store, or a `.aerofortress` folder. */
export function hasAeroData(directory: string): boolean {
  if (findAeroDataStore(realOrSame(directory)) !== null) {
    return true
  }
  try {
    return lstatSync(join(directory, AERO_DIR)).isDirectory()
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
export function aeroAutopilotPolicyPath(projectRoot: string): string {
  return join(resolveAeroDataDir(projectRoot), 'autopilot.toml')
}

export function readAeroAutopilotPolicyFile(projectRoot: string): Promise<AeroGuardedRead> {
  const { guard, dataDir } = resolveAeroDataLocation(projectRoot)
  return readGuardedFile(guard, join(dataDir, 'autopilot.toml'))
}

function escapeForRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** `text` with the external store's real path spelled `.aerofortress`, as every report shows it. */
export function redactAeroStoreText(location: AeroDataLocation, text: string): string {
  if (!location.external) {
    return text
  }
  const slashed = location.dataDir.replaceAll('\\', '/')
  const spellings = [...new Set([location.dataDir, slashed])].map(escapeForRegExp)
  const pattern = new RegExp(spellings.join('|'), process.platform === 'win32' ? 'gi' : 'g')
  return text.replace(pattern, AERO_DIR)
}

/** Same, for a project that may have no usable mapping (then the text is returned as it is). */
export function redactAeroStoreTextFor(projectRoot: string, text: string): string {
  try {
    return redactAeroStoreText(resolveAeroDataLocation(projectRoot), text)
  } catch {
    return text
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
    if (location.external && error instanceof Error) {
      error.message = redactAeroStoreText(location, error.message)
      if (error.stack) {
        error.stack = redactAeroStoreText(location, error.stack)
      }
      if ('path' in error && typeof error.path === 'string') {
        error.path = redactAeroStoreText(location, error.path)
      }
    }
    throw error
  }
}

/** The `.aerofortress/...` spelling a board is reported by, its real path only for a repo's own. */
export function aeroDataReportPath(location: AeroDataLocation, file: string): string {
  return location.external ? aeroDataRelativePath(location, file) : file
}
