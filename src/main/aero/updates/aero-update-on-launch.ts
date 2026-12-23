import { app } from 'electron'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  AERO_EXECUTABLE_NAME,
  AERO_INSTALL_MARKER_NAME
} from '../../../shared/aero/updates/aero-update-identity'
import { leaveAeroInstallFolder } from './aero-leave-install-folder'
import { parseStagedRecord } from './aero-update-decision'
import { isAeroInstallFolder, isLockHeld, resolveAeroUpdatePaths } from './aero-update-store'
import {
  AERO_APPLIED_FILE_NAME,
  AERO_SWAP_ATTEMPTED_ENV,
  launchAeroSwap
} from './aero-update-swap-launch'

// Short: nothing is on screen meanwhile, and a folder still in use is retried on the next launch.
const LAUNCH_WAIT_SECONDS = 6

function isFile(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isFile() === true
}

function readIfPresent(path: string): string {
  return isFile(path) ? readFileSync(path, 'utf8') : ''
}

/**
 * Swaps a finished build in as the app opens, so a plain restart (or a reboot) is enough to update. Call it
 * holding the single-instance lock and before any profile is opened or child started. True means this process
 * is exiting.
 */
export function exitToApplyStagedAeroUpdate(): boolean {
  leaveAeroInstallFolder()
  const runningCommit = typeof ORCA_BUILD_COMMIT === 'string' ? ORCA_BUILD_COMMIT : ''
  const attempted = process.env[AERO_SWAP_ATTEMPTED_ENV] === '1'
  delete process.env[AERO_SWAP_ATTEMPTED_ENV]
  // The helper reopens the app without arguments, so a launch carrying a link, file or mode is left alone.
  if (attempted || !app.isPackaged || process.platform !== 'win32' || process.argv.length > 1) {
    return false
  }
  try {
    const paths = resolveAeroUpdatePaths(process.env, process.execPath, process.resourcesPath)
    const staged = paths.workDir
      ? parseStagedRecord(readIfPresent(join(paths.workDir, 'staged.json')))
      : null
    if (
      !staged ||
      staged.sha === runningCommit ||
      // Swapped in once already: the user went back to an older build, and the button is the way forward again.
      staged.sha === readIfPresent(join(paths.workDir, AERO_APPLIED_FILE_NAME)).trim() ||
      isLockHeld(readIfPresent(join(paths.workDir, 'build.lock')), Date.now()) ||
      !isFile(join(paths.workDir, `staged-${staged.sha}`, AERO_EXECUTABLE_NAME)) ||
      !isAeroInstallFolder({
        installDir: paths.installDir,
        defaultInstallDir: paths.defaultInstallDir,
        markerPresent: isFile(join(paths.installDir, AERO_INSTALL_MARKER_NAME))
      })
    ) {
      return false
    }
    launchAeroSwap(paths, staged.sha, LAUNCH_WAIT_SECONDS)
    app.exit(0)
    return true
  } catch (error) {
    // An update must never keep the app from opening.
    console.error('[aero-update] Could not apply the staged build on launch:', error)
    return false
  }
}
