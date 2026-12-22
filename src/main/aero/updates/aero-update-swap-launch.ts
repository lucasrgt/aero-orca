import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnProcess } from '@orca/process-host'
import {
  AERO_EXECUTABLE_NAME,
  AERO_INSTALL_MARKER_NAME
} from '../../../shared/aero/updates/aero-update-identity'
import {
  AERO_HELPER_FILE_NAME,
  buildAeroSwapEnvironment,
  buildAeroSwapLaunch,
  buildAeroSwapScript
} from './aero-update-swap-script'
import type { AeroUpdatePaths } from './aero-update-store'

/** Set on the app the helper reopens, so a swap that failed opens the old build instead of retrying forever. */
export const AERO_SWAP_ATTEMPTED_ENV = 'AERO_SWAP_ATTEMPTED'

/** Starts the helper that waits for this process to exit, swaps the staged build in and reopens the app. */
export function launchAeroSwap(paths: AeroUpdatePaths, sha: string, waitSeconds: number): void {
  const folder = mkdtempSync(join(tmpdir(), 'aero-orca-apply-'))
  try {
    writeFileSync(join(folder, AERO_HELPER_FILE_NAME), buildAeroSwapScript(), 'utf8')
    const environment = buildAeroSwapEnvironment({
      pid: process.pid,
      installDir: paths.installDir,
      stagedDir: join(paths.workDir, `staged-${sha}`),
      stagedRecordPath: join(paths.workDir, 'staged.json'),
      executableName: AERO_EXECUTABLE_NAME,
      installMarkerName: AERO_INSTALL_MARKER_NAME,
      logPath: join(paths.workDir, 'apply.log'),
      resultPath: join(paths.workDir, 'apply-result.txt'),
      helperDir: folder,
      waitSeconds
    })
    // Hidden, and started so it outlives the app without a console of its own (see buildAeroSwapLaunch). It
    // starts in its own folder, which is how it is found; the script then moves out before deleting it.
    const launch = buildAeroSwapLaunch()
    spawnProcess({
      program: process.env.ComSpec || 'cmd.exe',
      args: launch.args,
      windowsVerbatimArguments: launch.windowsVerbatimArguments,
      cwd: folder,
      env: { ...process.env, ...environment, [AERO_SWAP_ATTEMPTED_ENV]: '1' },
      stdio: 'ignore'
    }).unref()
  } catch (error) {
    rmSync(folder, { recursive: true, force: true })
    throw error
  }
}
