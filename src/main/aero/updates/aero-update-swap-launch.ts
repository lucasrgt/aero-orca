import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnProcess } from '@orca/process-host'
import {
  AERO_EXECUTABLE_NAME,
  AERO_INSTALL_MARKER_NAME
} from '../../../shared/aero/updates/aero-update-identity'
import {
  AERO_HELPER_FILE_NAME,
  AERO_HELPER_STARTED_NAME,
  buildAeroSwapEnvironment,
  buildAeroSwapLaunch,
  buildAeroSwapScript
} from './aero-update-swap-script'
import type { AeroUpdatePaths } from './aero-update-store'

/** Set on the app the helper reopens, so a swap that failed opens the old build instead of retrying forever. */
export const AERO_SWAP_ATTEMPTED_ENV = 'AERO_SWAP_ATTEMPTED'
export const AERO_APPLIED_FILE_NAME = 'applied.txt'

const HELPER_START_TIMEOUT_MS = 5_000
/** Longer than any helper runs (its 120 s limit plus the rollback), so an older lock was left by a crash. */
const STALE_LOCK_MS = 5 * 60_000

function takeLock(lockDir: string): void {
  const held = statSync(lockDir, { throwIfNoEntry: false })
  if (held && Date.now() - held.mtimeMs > STALE_LOCK_MS) {
    rmSync(lockDir, { recursive: true, force: true })
  }
  // Fails when another swap holds it.
  mkdirSync(lockDir)
}

/** Blocks on purpose: the caller exits right after, and before this file exists the helper would die with it. */
function waitForHelper(startedPath: string): boolean {
  const pause = new Int32Array(new SharedArrayBuffer(4))
  const deadline = Date.now() + HELPER_START_TIMEOUT_MS
  while (!existsSync(startedPath)) {
    if (Date.now() > deadline) {
      return false
    }
    Atomics.wait(pause, 0, 0, 25)
  }
  return true
}

/** The script goes first, so a helper that starts late finds nothing to run; its folder may still be in use. */
function discardHelper(folder: string): void {
  for (const path of [join(folder, AERO_HELPER_FILE_NAME), folder]) {
    try {
      rmSync(path, { recursive: true, force: true })
    } catch {
      // A stray temp folder is harmless; the error that led here matters more.
    }
  }
}

/**
 * Starts the helper that waits for this process to exit, swaps the staged build in and reopens the app.
 * Returns once the helper is running on its own; throws, with nothing left behind, when it cannot start.
 */
export function launchAeroSwap(paths: AeroUpdatePaths, sha: string, waitSeconds: number): void {
  const lockDir = join(paths.workDir, 'apply.lock')
  takeLock(lockDir)
  let folder: string | null = null
  try {
    folder = mkdtempSync(join(tmpdir(), 'aero-orca-apply-'))
    writeFileSync(join(folder, AERO_HELPER_FILE_NAME), buildAeroSwapScript(), 'utf8')
    const environment = buildAeroSwapEnvironment({
      pid: process.pid,
      installDir: paths.installDir,
      stagedDir: join(paths.workDir, `staged-${sha}`),
      stagedSha: sha,
      stagedRecordPath: join(paths.workDir, 'staged.json'),
      executableName: AERO_EXECUTABLE_NAME,
      installMarkerName: AERO_INSTALL_MARKER_NAME,
      logPath: join(paths.workDir, 'apply.log'),
      resultPath: join(paths.workDir, 'apply-result.txt'),
      appliedPath: join(paths.workDir, AERO_APPLIED_FILE_NAME),
      lockDir,
      helperDir: folder,
      waitSeconds
    })
    // Hidden, and started so it outlives the app without a console of its own (see buildAeroSwapLaunch). It
    // starts in its own folder, which is how it is found; the script then moves out before deleting it.
    const launch = buildAeroSwapLaunch()
    const child = spawnProcess({
      program: process.env.ComSpec || 'cmd.exe',
      args: launch.args,
      windowsVerbatimArguments: launch.windowsVerbatimArguments,
      cwd: folder,
      env: { ...process.env, ...environment, [AERO_SWAP_ATTEMPTED_ENV]: '1' },
      stdio: 'ignore'
    })
    // A failed start also shows as the missing file below; unhandled, the event would crash the app.
    child.on('error', () => undefined)
    child.unref()
    if (!waitForHelper(join(folder, AERO_HELPER_STARTED_NAME))) {
      throw new Error('The update helper did not start')
    }
  } catch (error) {
    rmSync(lockDir, { recursive: true, force: true })
    if (folder) {
      discardHelper(folder)
    }
    throw error
  }
}
