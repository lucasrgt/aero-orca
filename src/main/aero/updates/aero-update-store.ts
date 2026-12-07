import { readFile, rm, stat } from 'node:fs/promises'
import { dirname, join, win32 } from 'node:path'
import {
  AERO_BUILD_LOCK_STALE_MS,
  AERO_EXECUTABLE_NAME,
  AERO_INSTALL_DIR_NAME,
  AERO_INSTALL_MARKER_NAME,
  AERO_UPDATE_WORK_DIR_NAME
} from '../../../shared/aero/updates/aero-update-identity'
import {
  parseBuildRecord,
  parseStagedRecord,
  type AeroBuildRecord,
  type AeroStagedRecord
} from './aero-update-decision'

export type AeroUpdatePaths = {
  workDir: string
  installDir: string
  /** Where `pnpm aero:install` puts the app when no folder is given; empty when LOCALAPPDATA is unset. */
  defaultInstallDir: string
  executablePath: string
  scriptPath: string
}

/** The work directory is the one the build script defaults to, unless a proof points both at a temp directory. */
export function resolveAeroUpdatePaths(
  env: NodeJS.ProcessEnv,
  executablePath: string,
  resourcesPath: string
): AeroUpdatePaths {
  const localAppData = env.LOCALAPPDATA
  const workDir =
    env.AERO_UPDATE_WORK_DIR || (localAppData ? join(localAppData, AERO_UPDATE_WORK_DIR_NAME) : '')
  return {
    workDir,
    installDir: dirname(executablePath),
    defaultInstallDir: localAppData ? join(localAppData, 'Programs', AERO_INSTALL_DIR_NAME) : '',
    executablePath,
    scriptPath: join(resourcesPath, 'aero-update', 'aero-local-update.mjs')
  }
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

export async function readStagedRecord(workDir: string): Promise<AeroStagedRecord | null> {
  const text = await readText(join(workDir, 'staged.json'))
  const staged = text === null ? null : parseStagedRecord(text)
  if (!staged) {
    return null
  }
  const exe = await stat(join(workDir, `staged-${staged.sha}`, AERO_EXECUTABLE_NAME)).catch(
    () => null
  )
  return exe?.isFile() ? staged : null
}

export async function readBuildRecord(workDir: string): Promise<AeroBuildRecord | null> {
  const text = await readText(join(workDir, 'build-status.json'))
  return text === null ? null : parseBuildRecord(text)
}

/** The same rule the builder applies: a lock names a live process and is younger than the stale limit. */
export function isLockHeld(
  text: string,
  now: number,
  isAlive: (pid: number) => boolean = processIsAlive
): boolean {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    // A torn lock file is stale.
    return false
  }
  if (typeof parsed !== 'object' || parsed === null || !('pid' in parsed)) {
    return false
  }
  const { pid } = parsed
  const startedAt = 'startedAt' in parsed ? parsed.startedAt : undefined
  if (typeof pid !== 'number' || typeof startedAt !== 'number') {
    return false
  }
  return now - startedAt < AERO_BUILD_LOCK_STALE_MS && isAlive(pid)
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM means the process exists but belongs to someone else, which still counts as running.
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'EPERM'
  }
}

export async function isBuildActive(workDir: string, now = Date.now()): Promise<boolean> {
  const text = await readText(join(workDir, 'build.lock'))
  return text !== null && isLockHeld(text, now)
}

function normalizeFolder(path: string): string {
  return win32
    .normalize(path)
    .replace(/[\\/]+$/, '')
    .toLowerCase()
}

/** Only the default install folder, or one `pnpm aero:install` marked, may be swapped; anything else is refused. */
export function isAeroInstallFolder(args: {
  installDir: string
  defaultInstallDir: string
  markerPresent: boolean
}): boolean {
  if (args.markerPresent) {
    return true
  }
  return (
    args.defaultInstallDir !== '' &&
    normalizeFolder(args.installDir) === normalizeFolder(args.defaultInstallDir)
  )
}

export async function checkAeroInstallFolder(paths: AeroUpdatePaths): Promise<boolean> {
  const marker = await stat(join(paths.installDir, AERO_INSTALL_MARKER_NAME)).catch(() => null)
  return isAeroInstallFolder({
    installDir: paths.installDir,
    defaultInstallDir: paths.defaultInstallDir,
    markerPresent: marker?.isFile() === true
  })
}

/** The helper reports once, after the app restarted; a failure is surfaced to the user and cleared. */
export async function consumeApplyResult(resultPath: string): Promise<string | null> {
  const text = (await readText(resultPath))?.trim()
  if (text === undefined) {
    return null
  }
  await rm(resultPath, { force: true })
  return text.startsWith('failed:') ? text.slice('failed:'.length).trim() : null
}
